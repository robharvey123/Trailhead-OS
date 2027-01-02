import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Pausing the SEO agent must stop new work, and a queued run must be claimed and closed. */

const m = vi.hoisted(() => ({ readAgent: vi.fn(), claimRequest: vi.fn(), recordPass: vi.fn(), sync: vi.fn(), jobs: vi.fn(), fire: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const rows = table === 'seo_sites' ? [{ id: 's1', name: 'Site', domain: 'x.uk', repo: 'o/r', auto_seo: true }] : []
      const q: unknown = new Proxy(() => undefined, {
        get: (_t, key) => (key === 'then' ? (ok: (v: unknown) => void) => ok({ data: rows, error: null }) : () => q),
      })
      return q
    },
  }),
}))
vi.mock('./agent-run', () => ({ readAgent: m.readAgent, claimRequest: m.claimRequest, recordPass: m.recordPass }))
vi.mock('./jobs-run', () => ({ runJobs: m.jobs }))
vi.mock('@/lib/growth/fix-pr-status', () => ({ syncFixPrStatuses: m.sync }))
vi.mock('@/lib/growth/fix-routine', () => ({ fireFixRoutine: m.fire, fixRoutineConfigured: () => true }))

import { runAutopilot } from './run'

// A Sunday before 06:00, so neither the daily results nor the weekly email is due.
const now = new Date('2027-01-03T05:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  m.jobs.mockResolvedValue({ checked: 0, errors: [] })
  m.claimRequest.mockResolvedValue('run-1')
})

describe('the SEO agent and its pause', () => {
  it('starts nothing and records nothing while paused, and leaves a queued run waiting', async () => {
    m.readAgent.mockResolvedValue({ stopped: 'The SEO agent is paused.', requestId: 'req', known: true })
    const out = await runAutopilot(now)
    expect(out).toMatchObject({ stopped: 'The SEO agent is paused.', errors: [] })
    for (const fn of [m.sync, m.jobs, m.fire, m.claimRequest, m.recordPass]) expect(fn).not.toHaveBeenCalled()
  })
  it('counts an unreadable agent as paused, and reports it', async () => {
    m.readAgent.mockRejectedValue(new Error('down'))
    const out = await runAutopilot(now)
    expect(out.errors).toEqual(['Agent: down'])
    expect(m.sync).not.toHaveBeenCalled()
  })
  it('claims a queued run and closes it', async () => {
    m.readAgent.mockResolvedValue({ stopped: null, requestId: 'req', known: true })
    await runAutopilot(now)
    expect(m.claimRequest).toHaveBeenCalledWith(expect.anything(), 'req')
    expect(m.sync).toHaveBeenCalled()
    expect(m.recordPass.mock.calls[0][3]).toBe('run-1')
  })
})
