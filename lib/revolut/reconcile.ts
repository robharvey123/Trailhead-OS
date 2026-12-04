// Month-end reconciliation of the bank feed. Pure: rows in, summary out.
//
// A line is "explained" once it is matched to an invoice, added as an expense
// or dismissed. Internal legs (currency exchanges, transfers between our own
// accounts) net to nothing and are counted apart. Declined, failed and
// reverted transactions never moved money and are left out.

import { roundMoney } from '@/lib/types'

export interface ReconcileRow {
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  state: string | null
  internal: boolean
  review_status: 'new' | 'matched' | 'expensed' | 'ignored' | 'explained'
}

export interface CurrencyReconciliation {
  currency: string
  moneyIn: number
  moneyOut: number
  fees: number
  /** Money in matched to invoices. */
  matchedIn: number
  /** Money out added as expenses. */
  expensedOut: number
  /** Dismissed lines, either direction. */
  dismissed: number
  /** Not yet reviewed, either direction. */
  unexplained: number
  unexplainedCount: number
  pendingCount: number
  internalCount: number
  lines: number
  /** Share of external lines that are explained, 0 to 100. 100 when there are none. */
  explainedPercent: number
}

const DEAD = new Set(['declined', 'failed', 'reverted'])

export function reconcile(rows: ReconcileRow[]): CurrencyReconciliation[] {
  const by = new Map<string, CurrencyReconciliation>()
  for (const row of rows) {
    if (row.state && DEAD.has(row.state)) continue
    let c = by.get(row.currency)
    if (!c) {
      c = {
        currency: row.currency,
        moneyIn: 0,
        moneyOut: 0,
        fees: 0,
        matchedIn: 0,
        expensedOut: 0,
        dismissed: 0,
        unexplained: 0,
        unexplainedCount: 0,
        pendingCount: 0,
        internalCount: 0,
        lines: 0,
        explainedPercent: 100,
      }
      by.set(row.currency, c)
    }
    if (row.internal) {
      c.internalCount += 1
      continue
    }
    const amount = Number(row.amount) || 0
    c.lines += 1
    c.fees += Number(row.fee) || 0
    if (row.direction === 'in') c.moneyIn += amount
    else c.moneyOut += amount
    if (row.state !== 'completed') c.pendingCount += 1

    if (row.review_status === 'new') {
      c.unexplained += amount
      c.unexplainedCount += 1
    } else if (row.review_status === 'ignored') {
      c.dismissed += amount
    } else if (row.review_status === 'matched' && row.direction === 'in') {
      c.matchedIn += amount
    } else if (row.review_status === 'expensed' && row.direction === 'out') {
      c.expensedOut += amount
    }
  }

  const rank = (cur: string) => (cur === 'GBP' ? 0 : cur === 'EUR' ? 1 : 2)
  return [...by.values()]
    .map((c) => ({
      ...c,
      moneyIn: roundMoney(c.moneyIn),
      moneyOut: roundMoney(c.moneyOut),
      fees: roundMoney(c.fees),
      matchedIn: roundMoney(c.matchedIn),
      expensedOut: roundMoney(c.expensedOut),
      dismissed: roundMoney(c.dismissed),
      unexplained: roundMoney(c.unexplained),
      explainedPercent: c.lines === 0 ? 100 : Math.floor(((c.lines - c.unexplainedCount) / c.lines) * 100),
    }))
    .sort((a, b) => rank(a.currency) - rank(b.currency) || a.currency.localeCompare(b.currency))
}

/** [start, end) of a YYYY-MM month in UTC, or the current month when the input is not valid. */
export function monthRange(month: string | undefined, now: Date = new Date()): { month: string; start: Date; end: Date; prev: string; next: string | null } {
  const valid = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  const y = valid ? Number(month!.slice(0, 4)) : now.getUTCFullYear()
  const m = valid ? Number(month!.slice(5, 7)) - 1 : now.getUTCMonth()
  const start = new Date(Date.UTC(y, m, 1))
  const end = new Date(Date.UTC(y, m + 1, 1))
  const fmt = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  return { month: fmt(start), start, end, prev: fmt(new Date(Date.UTC(y, m - 1, 1))), next: end > now ? null : fmt(end) }
}
