import { describe, expect, it } from 'vitest'
import { fromLocalInput, londonDateTime, reminderLabel, reminderPresets, toLocalInput } from './reminders'

describe('londonDateTime', () => {
  it('handles GMT and BST', () => {
    expect(londonDateTime('2026-12-14', 9).toISOString()).toBe('2026-12-14T09:00:00.000Z')
    expect(londonDateTime('2026-07-14', 9).toISOString()).toBe('2026-07-14T08:00:00.000Z')
  })
  it('round-trips a datetime-local value', () => {
    const d = fromLocalInput('2026-07-01T14:30')!
    expect(d.toISOString()).toBe('2026-07-01T13:30:00.000Z')
    expect(toLocalInput(d)).toBe('2026-07-01T14:30')
  })
})

describe('reminderPresets', () => {
  it('lands on 9am and offers later today before 5pm', () => {
    const now = new Date('2026-12-12T10:05:00Z') // Saturday
    const p = reminderPresets(now)
    expect(p[0].id).toBe('later')
    expect(p.find((x) => x.id === 'tomorrow')!.at.toISOString()).toBe('2026-12-13T09:00:00.000Z')
    expect(p.find((x) => x.id === 'next-week')!.at.toISOString()).toBe('2026-12-14T09:00:00.000Z')
    expect(p.find((x) => x.id === '2w')!.at.toISOString()).toBe('2026-12-26T09:00:00.000Z')
  })
  it('drops later today in the evening', () => {
    expect(reminderPresets(new Date('2026-12-12T22:00:00Z'))[0].id).toBe('tomorrow')
  })
})

describe('reminderLabel', () => {
  const now = new Date('2026-12-12T10:00:00Z')
  it('labels future and overdue', () => {
    expect(reminderLabel('2026-12-13T09:00:00Z', now)).toBe('Tomorrow 9:00')
    expect(reminderLabel('2026-12-12T15:00:00Z', now)).toBe('Today 15:00')
    expect(reminderLabel('2026-12-10T09:00:00Z', now)).toBe('2d overdue')
    expect(reminderLabel('2026-12-12T09:00:00Z', now)).toBe('Due 9:00')
  })
})
