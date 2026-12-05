// Report periods and comparison columns. Pure.
//
// A report runs over a period (a month, a quarter, a financial year, the year
// to date or custom dates) and can add comparison columns: the period before,
// the same period a year earlier, or one column per month across the period.

import { financialYear, type YearEnd } from '../ledger'
import { monthsBetween } from '../series'

export const PERIOD_KINDS = ['month', 'quarter', 'fy', 'ytd', 'custom'] as const
export type PeriodKind = (typeof PERIOD_KINDS)[number]

export const PERIOD_LABELS: Record<PeriodKind, string> = {
  month: 'Month',
  quarter: 'Quarter',
  fy: 'Financial year',
  ytd: 'Year to date',
  custom: 'Custom dates',
}

export const COMPARE_KINDS = ['none', 'prior', 'year', 'months'] as const
export type CompareKind = (typeof COMPARE_KINDS)[number]

export const COMPARE_LABELS: Record<CompareKind, string> = {
  none: 'No comparison',
  prior: 'Previous period',
  year: 'Same period last year',
  months: 'Month by month',
}

export interface PeriodSpec {
  kind: PeriodKind
  /** Any date inside the period. Moving it moves the period. */
  ref: string
  /** Custom dates only. */
  from?: string
  to?: string
  compare: CompareKind
}

export interface Range {
  from: string
  to: string
  label: string
  /** The total column after month by month columns. */
  total?: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const utc = (d: string) => new Date(`${d}T00:00:00Z`)
export const shortDay = (d: string) => dayFmt.format(utc(d))
export const monthLabel = (ym: string) => monthFmt.format(utc(`${ym}-01`))

export function addDays(date: string, days: number): string {
  const d = utc(date)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Moves a date by whole months, keeping the day where the month allows. */
export function addMonths(date: string, months: number): string {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7)) - 1 + months
  const year = y + Math.floor(m / 12)
  const month = ((m % 12) + 12) % 12 + 1
  return `${year}-${pad(month)}-${pad(Math.min(Number(date.slice(8, 10)), lastDay(year, month)))}`
}

export const monthEnd = (date: string) => {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  return `${y}-${pad(m)}-${pad(lastDay(y, m))}`
}

/** Whole months from one date to the next, so a quarter is 3 and a year 12. 0 when the range is not whole months. */
function wholeMonths(from: string, to: string): number {
  if (from.slice(8) !== '01' || monthEnd(to) !== to) return 0
  return monthsBetween(from, to).length
}

function rangeLabel(from: string, to: string): string {
  const months = wholeMonths(from, to)
  if (months === 1) return monthLabel(from.slice(0, 7))
  if (months > 1) return `${monthLabel(from.slice(0, 7))} to ${monthLabel(to.slice(0, 7))}`
  return `${shortDay(from)} to ${shortDay(to)}`
}

/** The main period a spec covers. */
export function mainRange(spec: PeriodSpec, ye: YearEnd): Range {
  const ref = spec.ref
  const y = Number(ref.slice(0, 4))
  const m = Number(ref.slice(5, 7))
  switch (spec.kind) {
    case 'month': {
      const from = `${y}-${pad(m)}-01`
      return { from, to: monthEnd(from), label: monthLabel(from.slice(0, 7)) }
    }
    case 'quarter': {
      // Quarters of the financial year, so a 31 March year end gives Apr to Jun first.
      const fy = financialYear(ref, ye)
      const fyFirst = fy.start.slice(8) === '01' ? fy.start : `${fy.start.slice(0, 7)}-01`
      const q = Math.floor((monthsBetween(fyFirst, ref).length - 1) / 3)
      const from = addMonths(fyFirst, q * 3)
      const to = monthEnd(addMonths(from, 2))
      return { from, to, label: `Q${q + 1}, ${rangeLabel(from, to)}` }
    }
    case 'fy': {
      const fy = financialYear(ref, ye)
      return { from: fy.start, to: fy.end, label: `Year to ${shortDay(fy.end)}` }
    }
    case 'ytd': {
      const fy = financialYear(ref, ye)
      return { from: fy.start, to: ref, label: `Year to date, ${shortDay(fy.start)} to ${shortDay(ref)}` }
    }
    case 'custom': {
      let from = isDate(spec.from) ? spec.from : `${y}-${pad(m)}-01`
      let to = isDate(spec.to) ? spec.to : ref
      if (from > to) [from, to] = [to, from]
      return { from, to, label: rangeLabel(from, to) }
    }
  }
}

/** The same length of time immediately before a range. */
export function priorRange(r: Range): Range {
  const months = wholeMonths(r.from, r.to)
  if (months > 0) {
    const from = addMonths(r.from, -months)
    const to = monthEnd(addMonths(r.from, -1))
    return { from, to, label: rangeLabel(from, to) }
  }
  const days = Math.round((utc(r.to).getTime() - utc(r.from).getTime()) / 86400000)
  const to = addDays(r.from, -1)
  const from = addDays(to, -days)
  return { from, to, label: rangeLabel(from, to) }
}

/** The same range a year earlier. */
export function lastYearRange(r: Range): Range {
  const from = addMonths(r.from, -12)
  const to = monthEnd(r.to) === r.to ? monthEnd(addMonths(r.to, -12)) : addMonths(r.to, -12)
  return { from, to, label: rangeLabel(from, to) }
}

export interface PeriodColumns {
  main: Range
  /** The value columns, newest first (main first) except month by month, which runs oldest first. */
  columns: Range[]
  /** True when the first two columns should get a change and change % column. */
  variance: boolean
}

export function periodColumns(spec: PeriodSpec, ye: YearEnd): PeriodColumns {
  const main = mainRange(spec, ye)
  switch (spec.compare) {
    case 'prior':
      return { main, columns: [main, priorRange(main)], variance: true }
    case 'year':
      return { main, columns: [main, lastYearRange(main)], variance: true }
    case 'months': {
      const months = monthsBetween(main.from, main.to)
      if (months.length <= 1) return { main, columns: [main], variance: false }
      const cols = months.map((ym, i) => {
        const from = i === 0 ? main.from : `${ym}-01`
        const to = i === months.length - 1 ? main.to : monthEnd(`${ym}-01`)
        return { from, to, label: monthLabel(ym) }
      })
      return { main, columns: [...cols, { ...main, label: 'Total', total: true }], variance: false }
    }
    default:
      return { main, columns: [main], variance: false }
  }
}

/** The spec for the period before or after this one, for the arrows. */
export function stepSpec(spec: PeriodSpec, ye: YearEnd, direction: -1 | 1): PeriodSpec {
  const main = mainRange(spec, ye)
  switch (spec.kind) {
    case 'month':
      return { ...spec, ref: addMonths(main.from, direction) }
    case 'quarter':
      return { ...spec, ref: addMonths(main.from, 3 * direction) }
    case 'fy':
    case 'ytd':
      return { ...spec, ref: addMonths(spec.ref, 12 * direction) }
    case 'custom': {
      const next = direction === -1 ? priorRange(main) : { from: addDays(main.to, 1), to: addDays(main.to, 1 + daysBetween(main.from, main.to)) }
      return { ...spec, from: next.from, to: next.to, ref: next.to }
    }
  }
}

function daysBetween(from: string, to: string): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / 86400000)
}

/** Reads a spec from query parameters, with safe defaults. */
export function parsePeriodSpec(params: Record<string, string | undefined>, today: string, defaults: Partial<PeriodSpec> = {}): PeriodSpec {
  const kind = (PERIOD_KINDS as readonly string[]).includes(params.period ?? '') ? (params.period as PeriodKind) : defaults.kind ?? 'ytd'
  const compare = (COMPARE_KINDS as readonly string[]).includes(params.compare ?? '') ? (params.compare as CompareKind) : defaults.compare ?? 'none'
  const ref = isDate(params.ref) ? params.ref : today
  return {
    kind,
    ref,
    from: isDate(params.from) ? params.from : undefined,
    to: isDate(params.to) ? params.to : undefined,
    compare,
  }
}

/** The query string for a spec. */
export function specParams(spec: PeriodSpec): Record<string, string> {
  const out: Record<string, string> = { period: spec.kind, ref: spec.ref, compare: spec.compare }
  if (spec.kind === 'custom') {
    if (spec.from) out.from = spec.from
    if (spec.to) out.to = spec.to
  }
  return out
}
