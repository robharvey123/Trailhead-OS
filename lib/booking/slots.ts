// Free times on the booking page. Pure: working hours, lunch and (optionally)
// the protected sales block from the day planner settings, minus calendar
// meetings with a buffer either side, from the minimum notice to the horizon.
// All times are London; the page shows them as UK time.

import type { PlannerSettings } from '@/lib/planner/settings'
import { toMinutes } from '@/lib/planner/settings'
import { minutesOnDay, minutesToIso } from '@/lib/planner/time'
import { addDays, londonTodayKey, weekday } from '@/lib/tasks/dates'

export interface SlotRules {
  minutes: number
  bufferMinutes: number
  noticeMinutes: number
  horizonDays: number
  /** May a booking land in the sales block? (A sales call is sales work.) */
  useSalesBlock: boolean
}

export interface BusyEvent {
  start_at: string
  end_at: string
  all_day?: boolean | null
}

type Interval = { start: number; end: number }

/** England and Wales bank holidays (gov.uk). Nobody can book these. Extend each year. */
export const BANK_HOLIDAYS = new Set([
  '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
  '2028-01-03', '2028-04-14', '2028-04-17', '2028-05-01', '2028-05-29', '2028-08-28', '2028-12-25', '2028-12-26',
])

/** Grid the start times sit on: quarter hours for short meetings, half hours for long ones. */
export function slotStep(minutes: number): number {
  return minutes <= 45 ? 15 : 30
}

/** Start times (ISO) free on one day. */
export function daySlots(dateKey: string, rules: SlotRules, settings: PlannerSettings, busy: BusyEvent[], now: Date): string[] {
  const todayKey = londonTodayKey(now)
  if (dateKey < todayKey || dateKey > addDays(todayKey, rules.horizonDays)) return []
  const wd = weekday(dateKey)
  if (!settings.workDays.includes(wd) || BANK_HOLIDAYS.has(dateKey)) return []

  const dayStart = toMinutes(settings.dayStart)
  const dayEnd = toMinutes(settings.dayEnd)
  const blocked: Interval[] = []
  for (const e of busy) {
    if (e.all_day) continue
    const s = minutesOnDay(e.start_at, dateKey)
    const en = minutesOnDay(e.end_at, dateKey)
    if (en <= 0 || s >= 1440) continue
    blocked.push({ start: s - rules.bufferMinutes, end: en + rules.bufferMinutes })
  }
  if (settings.lunchMinutes > 0) {
    const l = toMinutes(settings.lunchStart)
    blocked.push({ start: l, end: l + settings.lunchMinutes })
  }
  if (!rules.useSalesBlock && settings.salesMinutes > 0 && settings.salesDays.includes(wd)) {
    const s = toMinutes(settings.salesStart)
    blocked.push({ start: s, end: s + settings.salesMinutes })
  }

  const earliest = minutesOnDay(new Date(now.getTime() + rules.noticeMinutes * 60_000).toISOString(), dateKey)
  const step = slotStep(rules.minutes)
  const out: string[] = []
  for (let t = dayStart; t + rules.minutes <= dayEnd; t += step) {
    if (t < earliest) continue
    const end = t + rules.minutes
    if (blocked.some((b) => t < b.end && end > b.start)) continue
    out.push(minutesToIso(dateKey, t))
  }
  return out
}

/** Every bookable day from today to the horizon, with its free start times. Days with none are left out. */
export function availability(rules: SlotRules, settings: PlannerSettings, busy: BusyEvent[], now: Date): { date: string; slots: string[] }[] {
  const todayKey = londonTodayKey(now)
  const out: { date: string; slots: string[] }[] = []
  for (let i = 0; i <= rules.horizonDays; i++) {
    const date = addDays(todayKey, i)
    const slots = daySlots(date, rules, settings, busy, now)
    if (slots.length) out.push({ date, slots })
  }
  return out
}
