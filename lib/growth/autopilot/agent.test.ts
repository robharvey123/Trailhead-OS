import { describe, expect, it } from 'vitest'
import { describePass, repeatKey, standingStill, type PassCounts } from './agent'

const none: PassCounts = { merged: 0, live: 0, undone: 0, held: 0, started: 0, measured: 0, checked: 0, emailed: false, errors: [] }

describe('what reaches the run log', () => {
  it('leaves out a pass with nothing to do, unless someone asked for it', () => {
    expect(describePass(none, [], false)).toBeNull()
    expect(describePass(none, [{ kind: 'switched_on', detail: 'x', site: 'A' }], false)).toBeNull()
    expect(describePass(none, [], true)).toMatchObject({ status: 'succeeded', summary: 'Nothing was ready to do.', items: 0 })
  })
  it('says what happened, site by site', () => {
    const r = describePass({ ...none, live: 1, started: 1 }, [{ kind: 'live', detail: 'New title', site: 'Engineer OS' }], false)
    expect(r).toMatchObject({ status: 'succeeded', items: 2, error: null })
    expect(r?.summary).toBe('1 live and checked, 1 fix sent to be built.\nLive and checked: Engineer OS, New title')
  })
  it('marks a pass with a fault as failed, and logs a repeated one once a day', () => {
    const r = describePass({ ...none, errors: ['GitHub: down'] }, [], false)!
    expect(r).toMatchObject({ status: 'failed', error: 'GitHub: down', summary: 'Nothing finished.' })
    expect(repeatKey(r, '2027-01-02')).toBe('fault:2027-01-02:GitHub: down')
    expect(repeatKey(describePass({ ...none, live: 1, errors: ['x'] }, [], false)!, '2027-01-02')).toBeNull()
    expect(repeatKey(describePass({ ...none, live: 1 }, [], false)!, '2027-01-02')).toBeNull()
  })
})

describe('when it stands still', () => {
  const ok = { all_paused: false, agent_status: 'active', permission_level: 'auto_low_risk' }
  it('works only when active and allowed to act by itself', () => {
    expect(standingStill(ok)).toBeNull()
    expect(standingStill({ ...ok, all_paused: true })).toBe('All agents are paused.')
    expect(standingStill({ ...ok, agent_status: 'paused' })).toBe('The SEO agent is paused.')
    expect(standingStill({ ...ok, permission_level: 'draft' })).toContain('Auto low risk')
  })
})
