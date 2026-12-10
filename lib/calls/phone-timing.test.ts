import { describe, expect, it } from 'vitest'
import { callMinutes } from './phone-timing'

describe('callMinutes', () => {
  it('times from when the user left the page to when they came back', () => {
    expect(callMinutes({ startedAt: 0, awayAt: 2_000, endedAt: 2_000 + 7 * 60_000 })).toBe(7)
  })
  it('falls back to the dial time when the page never lost focus', () => {
    expect(callMinutes({ startedAt: 0, awayAt: null, endedAt: 150_000 })).toBe(3)
  })
  it('runs to now while the call is live', () => {
    expect(callMinutes({ startedAt: 0, awayAt: null, endedAt: null }, 60_000)).toBe(1)
  })
})
