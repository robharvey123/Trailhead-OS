// Pure date maths for retainers. Dates are YYYY-MM-DD strings, worked in UTC
// so a server's timezone can never move a day.

/** Direct Debit invoices go out this many days before the collection date, so
 *  the client has the invoice before the money leaves (Bacs advance notice is
 *  handled by GoCardless on top). */
export const DD_LEAD_DAYS = 7

/** A failed collection is retried once, this many working days later. */
export const RETRY_AFTER_WORKING_DAYS = 5
export const MAX_RETRIES = 1

function parse(date: string): Date {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function fmt(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  const d = parse(date)
  d.setUTCDate(d.getUTCDate() + days)
  return fmt(d)
}

/** Same day next month. billing_day is capped at 28 so it always exists. */
export function addMonth(date: string): string {
  const d = parse(date)
  return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())))
}

/** Monday to Friday only. UK bank holidays are not skipped. */
export function addWorkingDays(date: string, days: number): string {
  const d = parse(date)
  let left = days
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const dow = d.getUTCDay()
    if (dow !== 0 && dow !== 6) left--
  }
  return fmt(d)
}

/** The first date on or after `from` that falls on the billing day. */
export function firstBillingDate(from: string, billingDay: number): string {
  const d = parse(from)
  const day = Math.min(Math.max(Math.trunc(billingDay) || 1, 1), 28)
  const sameMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day))
  if (fmt(sameMonth) >= fmt(d)) return fmt(sameMonth)
  return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, day)))
}

/** When the invoice for a billing date should be raised. */
export function raiseOn(billingDate: string, method: 'direct_debit' | 'bank_transfer'): string {
  return method === 'direct_debit' ? addDays(billingDate, -DD_LEAD_DAYS) : billingDate
}

/** "January 2027" for the month a billing date covers. */
export function periodLabel(billingDate: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parse(billingDate))
}

/** "3 January 2027" */
export function longDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parse(date))
}

export function ordinal(day: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = day % 100
  return `${day}${s[(v - 20) % 10] || s[v] || s[0]}`
}

/**
 * The billing dates a retainer still owes an invoice for, up to and including
 * the one whose raise date has arrived. Normally one; more only if the cron
 * missed days. Capped so a bad start date cannot raise a year of invoices.
 */
export function dueBillingDates(input: {
  nextInvoiceDate: string | null
  endDate: string | null
  method: 'direct_debit' | 'bank_transfer'
  today: string
  max?: number
}): string[] {
  const out: string[] = []
  let next = input.nextInvoiceDate
  const max = input.max ?? 3
  while (next && raiseOn(next, input.method) <= input.today && out.length < max) {
    if (input.endDate && next > input.endDate) break
    out.push(next)
    next = addMonth(next)
  }
  return out
}
