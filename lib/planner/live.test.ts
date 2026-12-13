import { describe, expect, it } from 'vitest'
import { isLiveStatus, taskIsLive } from './live'

describe('live work for the planner', () => {
  it('keeps active, draft, planning and no status', () => {
    for (const s of ['Active', 'active', 'Draft', 'planning', null, undefined, '']) expect(isLiveStatus(s)).toBe(true)
  })
  it('drops paused and ended work', () => {
    for (const s of ['Paused', 'on_hold', 'On hold', 'Completed', 'completed', 'cancelled', 'Terminated']) expect(isLiveStatus(s)).toBe(false)
  })
  it('needs both the engagement and the project live', () => {
    expect(taskIsLive('Active', 'active')).toBe(true)
    expect(taskIsLive('Active', 'on_hold')).toBe(false)
    expect(taskIsLive('Paused', null)).toBe(false)
    expect(taskIsLive(null, null)).toBe(true)
  })
})
