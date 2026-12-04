// Time series for the Books charts and for Claude through MCP. Pure: the
// ledger in, plain rows out.

import { roundMoney } from '@/lib/types'
import type { Ledger, LedgerAccount } from './ledger'

export interface MonthRow {
  /** YYYY-MM */
  month: string
  income: number
  costs: number
  profit: number
}

const monthOf = (date: string) => date.slice(0, 7)

/** The months from one date to another, inclusive, as YYYY-MM. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let y = Number(from.slice(0, 4))
  let m = Number(from.slice(5, 7))
  const endY = Number(to.slice(0, 4))
  const endM = Number(to.slice(5, 7))
  while ((y < endY || (y === endY && m <= endM)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

/** Income, costs (before corporation tax) and profit for each month. */
export function monthlyProfit(ledger: Ledger, accounts: LedgerAccount[], from: string, to: string): MonthRow[] {
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const rows = new Map(monthsBetween(from, to).map((m) => [m, { month: m, income: 0, costs: 0, profit: 0 }]))
  for (const p of ledger.postings) {
    if (p.date < from || p.date > to) continue
    const a = byCode.get(p.code)
    const row = rows.get(monthOf(p.date))
    if (!a || !row) continue
    if (a.type === 'income') row.income -= p.amount
    else if (a.type === 'expense' && a.subtype !== 'tax') row.costs += p.amount
  }
  return [...rows.values()].map((r) => ({
    month: r.month,
    income: roundMoney(r.income),
    costs: roundMoney(r.costs),
    profit: roundMoney(r.income - r.costs),
  }))
}

/** Running balance of a set of accounts at each month end (positive is a debit). */
export function monthEndBalances(ledger: Ledger, codes: Set<string>, from: string, to: string): Array<{ month: string; balance: number }> {
  const months = monthsBetween(from, to)
  const sorted = ledger.postings.filter((p) => codes.has(p.code) && p.date <= to).sort((a, b) => a.date.localeCompare(b.date))
  let i = 0
  let running = 0
  return months.map((month) => {
    while (i < sorted.length && monthOf(sorted[i].date) <= month) {
      running += sorted[i].amount
      i += 1
    }
    return { month, balance: roundMoney(running) }
  })
}

/** Cash in the bank at each month end, from the ledger (all bank accounts, in pounds). */
export function monthlyCash(ledger: Ledger, accounts: LedgerAccount[], from: string, to: string) {
  const codes = new Set(accounts.filter((a) => a.bankAccountId).map((a) => a.code))
  return monthEndBalances(ledger, codes, from, to).map((r) => ({ month: r.month, cash: r.balance }))
}

/** Each director's loan account at each month end, as owed to them (positive) or by them (negative). */
export function monthlyLoans(ledger: Ledger, accounts: LedgerAccount[], from: string, to: string) {
  return accounts
    .filter((a) => a.subtype === 'director' && !a.archived)
    .map((a) => ({
      code: a.code,
      name: a.name,
      // A credit balance is money the company owes the director.
      points: monthEndBalances(ledger, new Set([a.code]), from, to).map((r) => ({ month: r.month, owedToDirector: roundMoney(-r.balance) })),
    }))
    .filter((l) => l.points.some((p) => p.owedToDirector !== 0))
}

/** Spend by cost account in a period, largest first. */
export function spendByAccount(ledger: Ledger, accounts: LedgerAccount[], from: string, to: string) {
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const totals = new Map<string, number>()
  for (const p of ledger.postings) {
    if (p.date < from || p.date > to) continue
    const a = byCode.get(p.code)
    if (!a || a.type !== 'expense' || a.subtype === 'tax') continue
    totals.set(a.code, (totals.get(a.code) ?? 0) + p.amount)
  }
  return [...totals.entries()]
    .map(([code, amount]) => ({ code, name: byCode.get(code)?.name ?? code, amount: roundMoney(amount) }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount)
}
