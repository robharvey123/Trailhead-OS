import { describe, expect, it, vi } from 'vitest'

// Minimal PostgREST stand-in: eq / in / is filters, order by created_at, limit.
const tables: Record<string, Array<Record<string, unknown>>> = {
  profiles: [
    { id: 'rob', role: 'owner', created_at: '2026-01-01' },
    { id: 'fran', role: 'sales', created_at: '2026-12-08' },
  ],
  google_tokens: [
    { id: 't-rob', user_id: 'rob', email: 'rob@trailheadholdings.uk', created_at: '2026-06-01' },
    // Newer than Rob's: the old "newest token" rule would have picked this one.
    { id: 't-fran', user_id: 'fran', email: 'francesca@trailheadholdings.uk', created_at: '2026-12-09' },
  ],
}

function query(table: string) {
  let rows = [...(tables[table] ?? [])]
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), q),
    in: (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
    is: (c: string, v: unknown) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
    order: (c: string, o: { ascending: boolean }) => ((rows = rows.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o.ascending ? 1 : -1))), q),
    limit: (n: number) => ((rows = rows.slice(0, n)), q),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (v: { data: unknown; error: null }) => unknown) => resolve({ data: rows, error: null }),
  }
  return q
}

vi.mock('@/lib/supabase/service', () => ({ createClient: () => ({ from: query }) }))

import { currentMailboxTokenId, getMailboxTokenFor, getOwnerToken, runWithMailbox } from './mailbox'

describe('mailbox selection', () => {
  it("defaults to the owner's connection, not the newest", async () => {
    expect((await getOwnerToken())?.id).toBe('t-rob')
  })

  it('gives a seat only its own connection', async () => {
    expect((await getMailboxTokenFor('fran', true))?.id).toBe('t-fran')
    expect(await getMailboxTokenFor('freddie', true)).toBeNull()
  })

  it("falls back to the owner's connection for an admin without one", async () => {
    expect((await getMailboxTokenFor('someone-admin', false))?.id).toBe('t-rob')
  })

  it('scopes the mailbox to the async work it wraps', async () => {
    expect(currentMailboxTokenId()).toBeNull()
    const inner = await runWithMailbox('t-fran', async () => {
      await Promise.resolve()
      return currentMailboxTokenId()
    })
    expect(inner).toBe('t-fran')
    expect(currentMailboxTokenId()).toBeNull()
  })
})
