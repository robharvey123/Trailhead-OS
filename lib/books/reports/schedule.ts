// When a saved report is emailed, and which period it covers. Pure.

import type { YearEnd } from '../ledger'
import { addDays, mainRange, monthEnd, stepSpec, type PeriodSpec } from './period'

export const SCHEDULES = ['none', 'weekly', 'monthly', 'quarterly'] as const
export type Schedule = (typeof SCHEDULES)[number]

export const SCHEDULE_LABELS: Record<Schedule, string> = {
  none: 'Not emailed',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

export const isSchedule = (v: unknown): v is Schedule => typeof v === 'string' && (SCHEDULES as readonly string[]).includes(v)

const weekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1 // Monday 1 .. Sunday 7

/**
 * The first send date after a date. Weekly runs on a weekday (1 Monday to 7
 * Sunday); monthly on a day of the month (1 to 28); quarterly on that day in
 * January, April, July and October.
 */
export function nextSendOn(schedule: Schedule, day: number, after: string): string | null {
  if (schedule === 'none') return null
  if (schedule === 'weekly') {
    const target = Math.min(Math.max(Math.round(day), 1), 7)
    let d = addDays(after, 1)
    while (weekday(d) !== target) d = addDays(d, 1)
    return d
  }
  const dom = String(Math.min(Math.max(Math.round(day), 1), 28)).padStart(2, '0')
  let y = Number(after.slice(0, 4))
  let m = Number(after.slice(5, 7))
  for (let i = 0; i < 15; i++) {
    const candidate = `${y}-${String(m).padStart(2, '0')}-${dom}`
    if (candidate > after && (schedule === 'monthly' || (m - 1) % 3 === 0)) return candidate
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return null
}

/** Describes a schedule in words, e.g. "Monthly on the 3rd". */
export function describeSchedule(schedule: Schedule, day: number): string {
  if (schedule === 'none') return SCHEDULE_LABELS.none
  if (schedule === 'weekly') return `Weekly on ${WEEKDAYS[Math.min(Math.max(day, 1), 7) - 1]}`
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'
  return `${SCHEDULE_LABELS[schedule]} on the ${day}${suffix}`
}

/**
 * The period an emailed report covers. A rolling report sent on a date covers
 * the last complete month or quarter, and the financial year or year to date
 * up to the day before. A report saved with fixed dates keeps them.
 */
export function sendSpec(spec: PeriodSpec, sendOn: string, rolling: boolean, ye: YearEnd): PeriodSpec {
  if (!rolling || spec.kind === 'custom') return spec
  const yesterday = addDays(sendOn, -1)
  if (spec.kind === 'month' || spec.kind === 'quarter') {
    const current = { ...spec, ref: sendOn }
    // If the send date is the last day of the period, that period is complete.
    if (mainRange(current, ye).to === sendOn && monthEnd(sendOn) === sendOn) return current
    return stepSpec(current, ye, -1)
  }
  return { ...spec, ref: yesterday }
}

/** Email addresses from a comma or line separated list. Invalid ones are dropped. */
export function parseRecipients(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[,;\s]+/) : []
  const out: string[] = []
  for (const raw of list) {
    const v = String(raw).trim().toLowerCase()
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 200 && !out.includes(v)) out.push(v)
  }
  return out.slice(0, 10)
}
