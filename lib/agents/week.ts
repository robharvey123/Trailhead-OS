/**
 * Monday-start weeks in Europe/London. A timestamp belongs to the week of its
 * London calendar date, so a run at 00:30 BST on a Monday (23:30 UTC Sunday)
 * counts in the new week, the same as the SQL view
 * date_trunc('week', started_at at time zone 'Europe/London').
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** The London calendar date (YYYY-MM-DD) of an instant. */
export function londonDate(at: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** Snap a calendar date (YYYY-MM-DD) to the Monday of its week. */
export function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const dow = d.getUTCDay() // 0 = Sun
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow))
  return d.toISOString().slice(0, 10)
}

/** Monday of the current London week. */
export function currentWeekStart(now: Date = new Date()): string {
  return mondayOf(londonDate(now))
}

/** Monday of the London week an instant falls in. */
export function weekStartOfInstant(at: Date | string): string {
  return mondayOf(londonDate(typeof at === 'string' ? new Date(at) : at))
}

export function addWeeks(weekStart: string, weeks: number): string {
  const d = new Date(`${weekStart}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + weeks * 7)
  return d.toISOString().slice(0, 10)
}

/** First day of the current London month (YYYY-MM-01). */
export function currentMonthStart(now: Date = new Date()): string {
  return `${londonDate(now).slice(0, 7)}-01`
}

/** The UTC instant London midnight of a date begins at. */
export function londonMidnightUtc(date: string): string {
  // London is UTC or UTC+1. Try both and keep the one whose London date matches.
  for (const offset of [0, -1]) {
    const candidate = new Date(`${date}T00:00:00Z`)
    candidate.setUTCHours(candidate.getUTCHours() + offset)
    const prev = new Date(candidate.getTime() - 1)
    if (londonDate(candidate) === date && londonDate(prev) !== date) return candidate.toISOString()
  }
  return `${date}T00:00:00.000Z`
}
