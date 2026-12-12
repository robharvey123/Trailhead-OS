import { beforeEach, describe, expect, it, vi } from 'vitest'

const upserts: Record<string, unknown>[] = []
let pausedAt: string | null = null
const reported: { message: string; route: string | null | undefined }[] = []

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { runs: 4, failures: 1, paused_at: pausedAt } }) }) }),
      upsert: async (row: Record<string, unknown>) => {
        upserts.push(row)
        return { error: null }
      },
    }),
  }),
}))

vi.mock('./errors', () => ({
  reportError: async (err: unknown, ctx: { route?: string | null }) => {
    reported.push({ message: err instanceof Error ? err.message : String(err), route: ctx.route })
  },
}))

const { withCronMonitor } = await import('./cron')

const req = () => new Request('https://app.test/api/cron/x')

describe('withCronMonitor', () => {
  beforeEach(() => {
    upserts.length = 0
    reported.length = 0
    pausedAt = null
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  })

  it('records a successful run and returns the response untouched', async () => {
    const res = await withCronMonitor('job-a', async () => Response.json({ ok: true, n: 3 }))(req())
    expect(await res.json()).toEqual({ ok: true, n: 3 })
    expect(upserts).toHaveLength(1)
    expect(upserts[0]).toMatchObject({ job: 'job-a', runs: 5, failures: 1 })
    expect(upserts[0].last_ok_at).toBeTruthy()
    expect(reported).toEqual([])
  })

  it('records and reports a 5xx with the error text', async () => {
    const res = await withCronMonitor('job-b', async () => Response.json({ error: 'Revolut 503' }, { status: 500 }))(req())
    expect(res.status).toBe(500)
    expect(upserts[0]).toMatchObject({ job: 'job-b', failures: 2, last_error: 'Revolut 503' })
    expect(reported).toEqual([{ message: 'Revolut 503', route: 'job-b' }])
  })

  it('records, reports and rethrows a thrown error', async () => {
    await expect(withCronMonitor('job-c', async () => { throw new Error('kaboom') })(req())).rejects.toThrow('kaboom')
    expect(upserts[0]).toMatchObject({ job: 'job-c', last_error: 'kaboom' })
    expect(reported[0].message).toBe('kaboom')
  })

  it('ignores unauthorised calls so nobody can fake a heartbeat', async () => {
    const res = await withCronMonitor('job-d', async () => Response.json({ error: 'Unauthorized' }, { status: 401 }))(req())
    expect(res.status).toBe(401)
    expect(upserts).toEqual([])
    expect(reported).toEqual([])
  })

  it('skips a paused job for Vercel, without a heartbeat', async () => {
    process.env.CRON_SECRET = 's3cret'
    pausedAt = '2026-12-12T00:00:00Z'
    let ran = false
    const authed = new Request('https://app.test/api/cron/x', { headers: { authorization: 'Bearer s3cret' } })
    const res = await withCronMonitor('job-p', async () => {
      ran = true
      return Response.json({ ok: true })
    })(authed)
    expect(await res.json()).toEqual({ skipped: 'paused', job: 'job-p' })
    expect(ran).toBe(false)
    expect(upserts).toHaveLength(0)
  })

  it('does not reveal a pause to a caller without the secret', async () => {
    process.env.CRON_SECRET = 's3cret'
    pausedAt = '2026-12-12T00:00:00Z'
    const res = await withCronMonitor('job-p', async () => new Response('no', { status: 401 }))(req())
    expect(res.status).toBe(401)
  })
})
