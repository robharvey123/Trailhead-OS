import { describe, expect, it } from 'vitest'
import { planFeedSync, type ParsedFeedEvent, type StoredFeedRow } from './feed-diff'

const ev = (uid: string, start: string, end: string, title = 'Viewing'): ParsedFeedEvent => ({
  uid,
  title,
  description: null,
  start_at: start,
  end_at: end,
  all_day: false,
  location: null,
})
const row = (id: string, e: ParsedFeedEvent, extra: Partial<StoredFeedRow> = {}): StoredFeedRow => ({
  id,
  external_uid: e.uid,
  colour: '#111',
  user_id: 'u1',
  title: e.title,
  description: e.description,
  start_at: e.start_at.replace('Z', '+00:00'),
  end_at: e.end_at.replace('Z', '+00:00'),
  all_day: e.all_day,
  location: e.location,
  ...extra,
})

describe('planFeedSync', () => {
  const a = ev('A', '2026-12-17T16:30:00.000Z', '2026-12-17T17:00:00.000Z')

  it('keeps an unchanged event as it is', () => {
    expect(planFeedSync([row('r1', a)], [a], '#111', 'u1')).toEqual({ inserts: [], updates: [], deletes: [], unchanged: 1 })
  })

  it('updates in place when the event moves or is renamed', () => {
    const moved = { ...a, start_at: '2026-12-17T17:00:00.000Z', end_at: '2026-12-17T17:30:00.000Z' }
    expect(planFeedSync([row('r1', a)], [moved], '#111', 'u1').updates).toEqual([{ id: 'r1', event: moved }])
    const renamed = { ...a, title: 'Viewing (moved room)' }
    expect(planFeedSync([row('r1', a)], [renamed], '#111', 'u1').updates).toEqual([{ id: 'r1', event: renamed }])
  })

  it('inserts new events and deletes ones that left the feed', () => {
    const b = ev('B', '2026-12-18T10:00:00.000Z', '2026-12-18T11:00:00.000Z')
    const plan = planFeedSync([row('r1', a)], [b], '#111', 'u1')
    expect(plan.inserts).toEqual([b])
    expect(plan.deletes).toEqual(['r1'])
  })

  it('matches occurrences sharing a uid by their time', () => {
    const one = ev('S', '2026-12-17T09:00:00.000Z', '2026-12-17T09:30:00.000Z')
    const two = ev('S', '2026-12-24T09:00:00.000Z', '2026-12-24T09:30:00.000Z')
    const plan = planFeedSync([row('r2', two), row('r1', one)], [one, two], '#111', 'u1')
    expect(plan).toEqual({ inserts: [], updates: [], deletes: [], unchanged: 2 })
  })

  it('fills in a missing owner or a new feed colour', () => {
    expect(planFeedSync([row('r1', a, { user_id: null })], [a], '#111', 'u1').updates).toHaveLength(1)
    expect(planFeedSync([row('r1', a)], [a], '#222', 'u1').updates).toHaveLength(1)
    // A sync with no user (manual sync) leaves the owner alone.
    expect(planFeedSync([row('r1', a)], [a], '#111').unchanged).toBe(1)
  })
})
