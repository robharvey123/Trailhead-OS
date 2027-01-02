import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const calls: Array<[string, unknown[]]> = []
let reply: { data: unknown; error: null } = { data: [], error: null }

// A query builder that records each call and resolves to `reply`.
function builder(): unknown {
  return new Proxy(
    {},
    {
      get(_t, name: string) {
        if (name === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve(reply).then(ok)
        return (...args: unknown[]) => {
          calls.push([name, args])
          return builder()
        }
      },
    }
  )
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => builder() } }))
vi.mock('@/lib/cowork-audit', () => ({ recordCoworkWrite: vi.fn(), listCoworkActivity: vi.fn() }))

async function tool(name: string) {
  const { tools } = await import('@/lib/mcp/tools')
  const found = tools.find((t) => t.name === name)
  if (!found) throw new Error(`${name} is not registered`)
  return found
}
const ID = '4d8a1964-6638-4bad-8d28-6d81c045b32a'

describe('meeting and lead MCP tools', () => {
  it('are registered with schemas that convert to JSON Schema', async () => {
    for (const name of ['list_meetings', 'get_meeting', 'resolve_meeting_action', 'list_leads']) {
      const t = await tool(name)
      expect(() => z.toJSONSchema(t.inputSchema)).not.toThrow()
    }
  })

  it('says which meetings have no notes and counts open actions', async () => {
    reply = {
      data: [
        { id: 'a', summary_md: null, meeting_actions: [] },
        { id: 'b', summary_md: '## Notes', meeting_actions: [{ status: 'open' }, { status: 'created' }] },
      ],
      error: null,
    }
    expect(await (await tool('list_meetings')).handler({})).toEqual({
      meetings: [
        { id: 'a', has_notes: false, open_actions: 0 },
        { id: 'b', has_notes: true, open_actions: 1 },
      ],
    })
  })

  it('leaves the transcript out unless asked', async () => {
    reply = { data: { id: ID, transcript: 'hello', meeting_contacts: [], meeting_actions: [] }, error: null }
    const get = await tool('get_meeting')
    expect(await get.handler({ id: ID })).not.toHaveProperty('transcript')
    expect(await get.handler({ id: ID, include_transcript: true })).toMatchObject({ transcript: 'hello', transcript_cut: false })
  })

  it('closes an action only with a task or a dismissal, and only while open', async () => {
    const resolve = await tool('resolve_meeting_action')
    await expect(resolve.handler({ id: ID })).rejects.toThrow()
    await expect(resolve.handler({ id: ID, task_id: ID, dismiss: true })).rejects.toThrow()
    calls.length = 0
    reply = { data: { id: ID, text: 'Send deck' }, error: null }
    await resolve.handler({ id: ID, dismiss: true })
    expect(calls).toContainEqual(['eq', ['status', 'open']])
    expect(calls).toContainEqual(['update', [{ status: 'dismissed', task_id: null }]])
  })

  it('hides dismissed leads by default', async () => {
    calls.length = 0
    reply = { data: [], error: null }
    await (await tool('list_leads')).handler({})
    expect(calls).toContainEqual(['neq', ['status', 'dismissed']])
  })
})
