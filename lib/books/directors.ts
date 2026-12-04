// Directors and shareholders: dividends, salary, the director's loan account
// and what can be paid out. Pure.

import { roundMoney } from '@/lib/types'
import { balanceSheet, financialYear, trialBalance, type Ledger, type LedgerAccount, type YearEnd } from './ledger'
import type { JournalLineInput } from './journals'

export const DIVIDENDS_CODE = '3200'
export const DIVIDENDS_PAYABLE_CODE = '2400'
export const DIRECTORS_SALARY_CODE = '7000'
export const EMPLOYER_NI_CODE = '7010'
export const PAYE_CODE = '2210'
export const SHARE_CAPITAL_CODE = '3000'

/** Overdrawn director's loan balances above this at any point are a benefit in kind. */
export const BIK_THRESHOLD = 10000

/** s455 rate on a loan to a participator. 35.75% on loans made on or after
 * 6 April 2026, 33.75% before. Checked on hillierhopkins.co.uk, 4 December 2026. */
export function s455Rate(date: string): number {
  return date >= '2026-04-06' ? 0.3575 : 0.3375
}

export interface Holder {
  id: string
  name: string
  shares: number
  shareClass: string
  dlaCode: string | null
  isDirector: boolean
  archived: boolean
}

export interface Allocation {
  shareholderId: string
  name: string
  shares: number
  amount: number
}

/**
 * Splits a dividend across the holders of one share class, by shares held.
 * Give the amount per share, or the total (then the rate per share is worked
 * out and each holder's amount rounded to the penny).
 */
export function allocateDividend(
  holders: Holder[],
  shareClass: string,
  input: { perShare?: number; total?: number }
): { perShare: number; total: number; allocations: Allocation[] } | { error: string } {
  const eligible = holders.filter((h) => !h.archived && h.shareClass === shareClass && h.shares > 0)
  const totalShares = eligible.reduce((s, h) => s + h.shares, 0)
  if (totalShares === 0) return { error: `No one holds ${shareClass} shares. Add shareholders first.` }
  let perShare: number
  if (input.perShare && input.perShare > 0) perShare = input.perShare
  else if (input.total && input.total > 0) perShare = Math.floor((input.total / totalShares) * 1e6) / 1e6
  else return { error: 'Enter the dividend per share or the total' }
  const allocations = eligible.map((h) => ({ shareholderId: h.id, name: h.name, shares: h.shares, amount: roundMoney(h.shares * perShare) }))
  if (allocations.some((a) => a.amount <= 0)) return { error: 'The dividend is too small to pay every holder at least a penny' }
  return { perShare, total: roundMoney(allocations.reduce((s, a) => s + a.amount, 0)), allocations }
}

/** Dr Dividends, Cr each holder's loan account, or Dividends payable when they have none. */
export function dividendJournalLines(allocations: Allocation[], holders: Holder[]): JournalLineInput[] {
  const byId = new Map(holders.map((h) => [h.id, h]))
  const total = roundMoney(allocations.reduce((s, a) => s + a.amount, 0))
  return [
    { accountCode: DIVIDENDS_CODE, debit: total, credit: 0, description: 'Dividend declared' },
    ...allocations.map((a) => ({
      accountCode: byId.get(a.shareholderId)?.dlaCode ?? DIVIDENDS_PAYABLE_CODE,
      debit: 0,
      credit: a.amount,
      description: `Dividend, ${a.name}, ${a.shares} shares`,
    })),
  ]
}

export interface SalaryInput {
  gross: number
  /** Income tax and employee NI deducted. */
  deductions: number
  employerNi: number
}

/**
 * A month's salary for a director. The net pay is owed to them on their loan
 * account until it is paid out; tax and NI are owed to HMRC.
 */
export function salaryJournalLines(input: SalaryInput, holder: Holder): JournalLineInput[] | { error: string } {
  const gross = roundMoney(input.gross)
  const deductions = roundMoney(input.deductions || 0)
  const employerNi = roundMoney(input.employerNi || 0)
  if (!(gross > 0)) return { error: 'Enter the gross salary' }
  if (deductions < 0 || employerNi < 0) return { error: 'Amounts must be positive' }
  if (deductions >= gross) return { error: 'Deductions must be less than the gross salary' }
  if (!holder.dlaCode) return { error: `${holder.name} has no loan account. Give them one first.` }
  const lines: JournalLineInput[] = [
    { accountCode: DIRECTORS_SALARY_CODE, debit: gross, credit: 0, description: `Salary, ${holder.name}` },
    { accountCode: holder.dlaCode, debit: 0, credit: roundMoney(gross - deductions), description: `Net pay, ${holder.name}` },
  ]
  if (employerNi > 0) lines.push({ accountCode: EMPLOYER_NI_CODE, debit: employerNi, credit: 0, description: `Employer's NI, ${holder.name}` })
  if (deductions + employerNi > 0) lines.push({ accountCode: PAYE_CODE, debit: 0, credit: roundMoney(deductions + employerNi), description: `PAYE and NI, ${holder.name}` })
  return lines
}

// ── Director's loan account ──────────────────────────────

const addMonths = (date: string, months: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, last))
  return d.toISOString().slice(0, 10)
}

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export interface LoanSummary {
  code: string
  /** Positive: the director owes the company (overdrawn). Negative: the company owes the director. */
  balance: number
  /** The most the account was overdrawn in this financial year. */
  peakOverdrawn: number
  lastYearEnd: string
  /** Overdrawn at the last year end. */
  overdrawnAtYearEnd: number
  /** The day s455 falls due on what was overdrawn at the last year end. */
  s455Due: string
  /** s455 that would be due if nothing more is repaid, on the balance still overdrawn from last year end. */
  s455AtRisk: number
  benefitInKind: boolean
}

export function loanSummary(ledger: Ledger, code: string, asAt: string, ye: YearEnd): LoanSummary {
  const fy = financialYear(asAt, ye)
  const lastYearEnd = addDays(fy.start, -1)
  let balance = 0
  let atYearEnd = 0
  let peak = 0
  for (const p of ledger.postings) {
    if (p.code !== code || p.date > asAt) continue
    balance += p.amount
    if (p.date <= lastYearEnd) atYearEnd = balance
    else peak = Math.max(peak, balance)
  }
  balance = roundMoney(balance)
  const overdrawnAtYearEnd = roundMoney(Math.max(0, atYearEnd))
  // Repayments since the year end reduce the charge, as long as they are made
  // within nine months of it.
  const stillOut = roundMoney(Math.min(overdrawnAtYearEnd, Math.max(0, balance)))
  return {
    code,
    balance,
    peakOverdrawn: roundMoney(Math.max(peak, Math.max(0, atYearEnd))),
    lastYearEnd,
    overdrawnAtYearEnd,
    s455Due: addDays(addMonths(lastYearEnd, 9), 1),
    s455AtRisk: roundMoney(stillOut * s455Rate(lastYearEnd)),
    benefitInKind: Math.max(peak, atYearEnd) > BIK_THRESHOLD,
  }
}

// ── What can be paid out ────────────────────────────────

/** Corporation tax on a year's profit: 19% to £50,000, 25% from £250,000,
 * marginal relief between (single company, a full 12 month year). */
export function corporationTax(profit: number): number {
  if (profit <= 0) return 0
  if (profit <= 50000) return roundMoney(profit * 0.19)
  if (profit >= 250000) return roundMoney(profit * 0.25)
  return roundMoney(profit * 0.25 - (3 / 200) * (250000 - profit))
}

export interface Reserves {
  /** Profit and loss reserve brought forward, less dividends already declared. */
  broughtForward: number
  profitForYear: number
  taxEstimate: number
  /** What is left to pay as dividends. */
  available: number
}

/** Distributable reserves at a date: retained profit after an estimate of this year's corporation tax. */
export function distributableReserves(ledger: Ledger, accounts: LedgerAccount[], asAt: string, ye: YearEnd): Reserves {
  const bs = balanceSheet(ledger, accounts, asAt, ye)
  const shareCapital = bs.equity.lines.filter((l) => l.code === SHARE_CAPITAL_CODE).reduce((s, l) => s + l.amount, 0)
  // Any corporation tax already provided for is in the balance sheet, so only
  // the year's own charge is estimated when none has been booked yet.
  const booked = trialBalance(ledger, accounts, asAt, ye).find((b) => b.account.code === '8000')?.balance ?? 0
  const taxEstimate = booked > 0 ? 0 : corporationTax(bs.profitForYear)
  const broughtForward = roundMoney(bs.equity.total - shareCapital)
  return {
    broughtForward,
    profitForYear: bs.profitForYear,
    taxEstimate,
    available: roundMoney(broughtForward + bs.profitForYear - taxEstimate),
  }
}
