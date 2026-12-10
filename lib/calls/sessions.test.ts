import { describe, expect, it } from 'vitest'
import { roomExpiry, summariseSessions } from './sessions'
import type { DailySession } from './daily'

const p = (id: string, name: string | null) => ({ participant_id: id, user_name: name, join_time: 0, duration: 0 })
const s = (start: number, duration: number, people: ReturnType<typeof p>[]): DailySession => ({
  id: `s${start}`, room: 'r', start_time: start, duration, ongoing: false, participants: people,
})

describe('summariseSessions', () => {
  it('ignores solo sessions', () => {
    expect(summariseSessions([s(1000, 60, [p('a', 'Rob')])])).toBeNull()
  })

  it('spans every real session and keeps each name once', () => {
    const out = summariseSessions([
      s(1000, 600, [p('a', 'Rob Harvey'), p('b', 'Noah')]),
      s(500, 30, [p('c', 'Rob Harvey')]),
      s(2000, 900, [p('d', 'rob harvey'), p('e', 'Noah'), p('f', 'Jane')]),
    ])
    expect(out).toEqual({
      startedAt: new Date(1000_000).toISOString(),
      endedAt: new Date(2900_000).toISOString(),
      durationSeconds: 1900,
      names: ['Rob Harvey', 'Noah', 'Jane'],
    })
  })
})

describe('roomExpiry', () => {
  const now = new Date('2026-12-10T10:00:00Z')
  it('is six hours out for an instant call', () => {
    expect(roomExpiry(now).toISOString()).toBe('2026-12-10T16:00:00.000Z')
  })
  it('runs two hours past a later scheduled call', () => {
    expect(roomExpiry(now, new Date('2026-12-12T15:00:00Z')).toISOString()).toBe('2026-12-12T17:00:00.000Z')
  })
})
