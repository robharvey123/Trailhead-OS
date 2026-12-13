import { describe, expect, it } from 'vitest'
import { availability, daySlots, slotStep, type SlotRules } from './slots'
import { DEFAULT_PLANNER_SETTINGS, resolvePlannerSettings, toMinutes } from '@/lib/planner/settings'
import { minutesToIso } from '@/lib/planner/time'

const MON = '2026-12-14'
const at = (d: string, t: string) => minutesToIso(d, toMinutes(t))
const rules: SlotRules = { minutes: 30, bufferMinutes: 10, noticeMinutes: 240, horizonDays: 14, useSalesBlock: true }
const s = DEFAULT_PLANNER_SETTINGS
const times = (isos: string[]) => isos.map((i) => new Date(i).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }))

describe('booking slots', () => {
  const sunday = new Date(at('2026-12-13', '20:00'))

  it('offers the working day on the grid, minus lunch', () => {
    const t = times(daySlots(MON, rules, s, [], sunday))
    expect(t[0]).toBe('08:30')
    expect(t[t.length - 1]).toBe('17:00')
    expect(t).toContain('12:00')
    expect(t).not.toContain('12:15') // runs into lunch at 12:30
    expect(t).not.toContain('12:30')
    expect(t).toContain('13:15')
  })

  it('keeps clear of meetings with a buffer either side', () => {
    const busy = [{ start_at: at(MON, '10:00'), end_at: at(MON, '11:00') }]
    const t = times(daySlots(MON, rules, s, busy, sunday))
    expect(t).not.toContain('09:30') // ends 10:00, inside the 10 minute buffer
    expect(t).toContain('09:15')
    expect(t).not.toContain('11:00')
    expect(t).toContain('11:15')
  })

  it('can keep the sales block clear', () => {
    const t = times(daySlots(MON, { ...rules, useSalesBlock: false }, s, [], sunday))
    expect(t).not.toContain('10:00')
    expect(t).toContain('09:00')
    expect(t).toContain('11:30')
  })

  it('respects notice, work days and the horizon', () => {
    const mondayMorning = new Date(at(MON, '09:00'))
    expect(times(daySlots(MON, rules, s, [], mondayMorning))[0]).toBe('13:15') // 4h notice from 09:00, then lunch
    expect(daySlots('2026-12-19', rules, s, [], sunday)).toEqual([]) // Saturday
    expect(daySlots('2027-01-30', rules, s, [], sunday)).toEqual([])
    const days = availability(rules, resolvePlannerSettings({ workDays: [1, 3] }), [], sunday).map((d) => d.date)
    expect(days.slice(0, 3)).toEqual(['2026-12-14', '2026-12-16', '2026-12-21'])
  })

  it('uses half hours for long meetings', () => {
    expect(slotStep(30)).toBe(15)
    expect(slotStep(60)).toBe(30)
  })

  it('never offers a bank holiday', () => {
    expect(daySlots('2026-12-25', rules, s, [], new Date('2026-12-14T09:00:00Z'))).toEqual([])
  })
})
