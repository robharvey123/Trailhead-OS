// The double entry ledger. Pure: records in, postings and reports out, all in
// pounds.
//
// Most postings are derived from the records they come from, every time the
// books are read, so they never drift:
//
//   Invoice issued      Dr Trade debtors (gross)   Cr Sales (net), Cr VAT
//   Invoice payment     Dr Bank                    Cr Trade debtors
//   Direct Debit        Dr GoCardless clearing     Cr Trade debtors (the payout line is explained to 1260)
//   GoCardless fees     Dr Bank charges            Cr GoCardless clearing
//   Expense             Dr cost account (+ VAT)    Cr Bank, or Cr Director's loan when paid personally
//   Bank line, other    Dr/Cr Bank                 Cr/Dr the account it is explained to, else Suspense
//   Bank fee            Dr Bank charges            Cr Bank
//   Supplier bill       Dr cost account (+ VAT)    Cr Trade creditors
//   Bill paid from bank Dr Trade creditors         Cr Bank (the line is explained to 2100)
//   Fixed assets        monthly depreciation and disposals (year-end.ts)
//   Period adjustments  accruals, prepayments and their reversals (year-end.ts)
//   Exchange or own-account transfer legs go through Transfers between own accounts.
//
// Manual journals (opening balances, adjustments) are stored and added as they are.

import { LEGACY_CATEGORY_ACCOUNTS } from './expense-accounts'
import { roundMoney } from '@/lib/types'
import { billPostings, type Bill, type BillPayment } from './bills'
import { adjustmentPostings, assetPostings, type FixedAsset, type PeriodAdjustment } from './year-end'

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'

export interface LedgerAccount {
  code: string
  name: string
  type: AccountType
  subtype: string
  bankAccountId: string | null
  system: boolean
  archived: boolean
}

/** Nominal codes the automatic postings use. Seeded by the ledger migration. */
export const CODES = {
  debtors: '1100',
  creditors: '2100',
  notInFeed: '1250',
  gocardless: '1260',
  transfers: '1290',
  unknownBank: '1299',
  vat: '2200',
  directorLoan: '2500',
  retainedEarnings: '3100',
  sales: '4000',
  bankCharges: '6800',
  otherExpenses: '6900',
  currency: '6950',
  suspense: '9999',
} as const

/** The account each old expense category name posts to. Expenses now carry their own account code. */
export const CATEGORY_ACCOUNTS: Record<string, string> = LEGACY_CATEGORY_ACCOUNTS

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
}

export const SUBTYPE_LABELS: Record<string, string> = {
  fixed_asset: 'Fixed assets',
  current_asset: 'Debtors and other current assets',
  bank: 'Bank',
  suspense: 'Suspense',
  current_liability: 'Current liabilities',
  director: 'Director’s loan',
  long_term_liability: 'Long term liabilities',
  share_capital: 'Share capital',
  retained_earnings: 'Retained earnings',
  dividends: 'Dividends',
  sales: 'Sales',
  other_income: 'Other income',
  cost_of_sales: 'Cost of sales',
  overhead: 'Overheads',
  staff: 'Staff costs',
  tax: 'Tax',
}

// ── Inputs ───────────────────────────────────────────────

export interface LedgerInvoice {
  id: string
  number: string
  date: string
  customer: string
  currency: string
  fxRateToGbp: number
  netGbp: number
  vatGbp: number
}

export interface LedgerPayment {
  id: string
  invoiceId: string
  date: string
  amount: number
  currency: string
  bankTransactionId: string | null
  /** invoice_payments.method. 'direct_debit' lands in GoCardless clearing until paid out. */
  method?: string | null
}

/** Fees GoCardless kept from one payout, in pounds. */
export interface LedgerGoCardlessFee {
  id: string
  date: string
  amount: number
  reference: string | null
}

export interface LedgerExpense {
  id: string
  date: string
  description: string
  /** Gross, in the expense's currency. */
  amount: number
  currency: string
  /** Legacy category name, used only when ledgerCode is missing. */
  category?: string | null
  /** VAT inside the gross, in pounds. Only reclaimed when VAT registered. */
  vatGbp: number
  ledgerCode: string | null
  bankTransactionId: string | null
}

export interface LedgerBankAccount {
  id: string
  externalId: string
  currency: string
  /** Balance the bank last reported. */
  balance: number
  name: string
}

export interface LedgerBankLine {
  id: string
  accountExternalId: string | null
  date: string
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  billAmount: number | null
  billCurrency: string | null
  internal: boolean
  state: string | null
  reviewStatus: string
  ledgerCode: string | null
  amountGbp: number | null
  description: string
  /** The supplier bill this line pays, if any. */
  billId?: string | null
}

export interface LedgerJournal {
  id: string
  date: string
  kind: 'manual' | 'opening' | 'dividend' | 'salary' | 'tax'
  reference: string | null
  description: string
  lines: Array<{ accountCode: string; debit: number; credit: number; description: string | null }>
}

export interface LedgerInput {
  accounts: LedgerAccount[]
  bankAccounts: LedgerBankAccount[]
  invoices: LedgerInvoice[]
  payments: LedgerPayment[]
  expenses: LedgerExpense[]
  bankLines: LedgerBankLine[]
  journals: LedgerJournal[]
  /** Supplier bills. Optional so callers from before bills still work. */
  bills?: Bill[]
  /** The fixed asset register, for depreciation and disposals. */
  fixedAssets?: FixedAsset[]
  /** Accruals, prepayments, deferred and accrued income. */
  adjustments?: PeriodAdjustment[]
  /** GoCardless payout fees. */
  gocardlessFees?: LedgerGoCardlessFee[]
  vatRegistered: boolean
  /** The first day the books cover. Records before it are left out: the
   * opening balances journal carries them. */
  booksStart?: string | null
}

// ── Output ───────────────────────────────────────────────

export type SourceKind = 'invoice' | 'payment' | 'expense' | 'bank' | 'journal' | 'currency' | 'bill' | 'asset' | 'adjustment'

export interface Posting {
  date: string
  code: string
  /** Positive is a debit, negative a credit. */
  amount: number
  description: string
  source: { kind: SourceKind; id: string }
  /** Who the posting is with: the customer, supplier or merchant, where known. */
  party?: string
  /** The client, engagement, project and workstream it belongs to, where tagged. Added after the ledger is built. */
  dims?: PostingDims
}

/** Ids of the client account, engagement, project and workstream a posting belongs to. */
export interface PostingDims {
  client?: string
  engagement?: string
  project?: string
  workstream?: string
}

export type IssueKind =
  | 'unconverted'
  | 'estimated_rate'
  | 'expense_unconverted'
  | 'expense_mismatch'
  | 'unknown_account'
  | 'unknown_bank'

export interface LedgerIssue {
  kind: IssueKind
  id: string
  date: string
  description: string
  amount: number
  currency: string
}

export interface Ledger {
  postings: Posting[]
  issues: LedgerIssue[]
  /** Bank ledger code for each bank account external id. */
  bankCodes: Map<string, string>
}

const DEAD_STATES = new Set(['declined', 'failed', 'reverted'])

const near = (a: number, b: number) => Math.abs(a - b) < 0.005

export function buildLedger(input: LedgerInput): Ledger {
  const postings: Posting[] = []
  const issues: LedgerIssue[] = []
  const known = new Set(input.accounts.map((a) => a.code))

  const bankCodes = new Map<string, string>()
  const byBankId = new Map(input.accounts.filter((a) => a.bankAccountId).map((a) => [a.bankAccountId as string, a.code]))
  for (const b of input.bankAccounts) {
    const code = byBankId.get(b.id)
    if (code) bankCodes.set(b.externalId, code)
  }
  const bankCode = (line: LedgerBankLine) => (line.accountExternalId ? bankCodes.get(line.accountExternalId) : undefined) ?? CODES.unknownBank

  const post = (date: string, code: string, amount: number, description: string, kind: SourceKind, id: string, party?: string) => {
    const value = roundMoney(amount)
    if (value === 0) return
    if (input.booksStart && kind !== 'journal' && date < input.booksStart) return
    const posting: Posting = { date, code, amount: value, description, source: { kind, id } }
    if (party) posting.party = party
    postings.push(posting)
  }
  const accountOr = (code: string | null | undefined, fallback: string, issue: Omit<LedgerIssue, 'kind'>) => {
    if (!code) return fallback
    if (known.has(code)) return code
    issues.push({ kind: 'unknown_account', ...issue })
    return CODES.suspense
  }

  const invoices = new Map(input.invoices.map((i) => [i.id, i]))
  const liveLines = input.bankLines.filter((l) => !DEAD_STATES.has(l.state ?? ''))
  const lines = new Map(liveLines.map((l) => [l.id, l]))

  // Pound value of every live bank line.
  const paymentByLine = new Map(input.payments.filter((p) => p.bankTransactionId).map((p) => [p.bankTransactionId as string, p]))
  const rates = exchangeRates(liveLines)
  const gbp = new Map<string, number>()
  for (const line of liveLines) {
    const value = lineValueGbp(line, paymentByLine.get(line.id), invoices, rates)
    if (value.amount == null) {
      issues.push({ kind: 'unconverted', id: line.id, date: line.date, description: line.description, amount: line.amount, currency: line.currency })
      continue
    }
    if (value.estimated) {
      issues.push({ kind: 'estimated_rate', id: line.id, date: line.date, description: line.description, amount: line.amount, currency: line.currency })
    }
    gbp.set(line.id, value.amount)
  }

  // Invoices.
  for (const inv of input.invoices) {
    const label = `Invoice ${inv.number}${inv.customer ? `, ${inv.customer}` : ''}`
    const party = inv.customer || undefined
    post(inv.date, CODES.debtors, inv.netGbp + inv.vatGbp, label, 'invoice', inv.id, party)
    post(inv.date, CODES.sales, -inv.netGbp, label, 'invoice', inv.id, party)
    post(inv.date, CODES.vat, -inv.vatGbp, label, 'invoice', inv.id, party)
  }

  // Payments against invoices.
  const used = new Set<string>()
  for (const p of input.payments) {
    const inv = invoices.get(p.invoiceId)
    const fx = inv && inv.currency === p.currency ? inv.fxRateToGbp : p.currency === 'GBP' ? 1 : inv?.fxRateToGbp ?? 1
    const debtorValue = roundMoney(p.amount * fx)
    const label = `Payment for invoice ${inv?.number ?? ''}`.trim()
    const party = inv?.customer || undefined
    post(p.date, CODES.debtors, -debtorValue, label, 'payment', p.id, party)
    const line = p.bankTransactionId ? lines.get(p.bankTransactionId) : undefined
    const lineValue = line ? gbp.get(line.id) : undefined
    if (line && lineValue != null) {
      used.add(line.id)
      post(line.date, bankCode(line), lineValue, label, 'payment', p.id, party)
      post(p.date, CODES.currency, debtorValue - lineValue, `${label}, exchange difference`, 'payment', p.id, party)
    } else {
      if (line) used.add(line.id)
      const holding = p.method === 'direct_debit' && known.has(CODES.gocardless) ? CODES.gocardless : CODES.notInFeed
      post(p.date, holding, debtorValue, label, 'payment', p.id, party)
    }
  }

  // GoCardless keeps its fees from each payout.
  if (known.has(CODES.gocardless)) {
    for (const fee of input.gocardlessFees ?? []) {
      const label = `GoCardless fees${fee.reference ? `, payout ${fee.reference}` : ''}`
      post(fee.date, CODES.bankCharges, fee.amount, label, 'bank', fee.id, 'GoCardless')
      post(fee.date, CODES.gocardless, -fee.amount, label, 'bank', fee.id, 'GoCardless')
    }
  }

  // Expenses.
  for (const e of input.expenses) {
    const line = e.bankTransactionId ? lines.get(e.bankTransactionId) : undefined
    const lineValue = line ? gbp.get(line.id) : undefined
    if (line) used.add(line.id)
    let gross: number
    // The bank line is what was paid. Pennies of difference (card rounding on
    // a foreign spend) take the bank's figure rather than going to suspense.
    if (e.currency === 'GBP') gross = lineValue != null && Math.abs(lineValue - e.amount) <= 1 ? lineValue : e.amount
    else if (lineValue != null) gross = lineValue
    else {
      issues.push({ kind: 'expense_unconverted', id: e.id, date: e.date, description: e.description, amount: e.amount, currency: e.currency })
      continue
    }
    const vat = input.vatRegistered ? Math.min(e.vatGbp, gross) : 0
    const code = accountOr(e.ledgerCode ?? CATEGORY_ACCOUNTS[e.category ?? ''], CODES.otherExpenses, {
      id: e.id,
      date: e.date,
      description: e.description,
      amount: e.amount,
      currency: e.currency,
    })
    const party = line?.description || e.description
    post(e.date, code, gross - vat, e.description, 'expense', e.id, party)
    post(e.date, CODES.vat, vat, e.description, 'expense', e.id, party)
    if (line && lineValue != null) {
      post(line.date, bankCode(line), -lineValue, e.description, 'expense', e.id, party)
      if (!near(lineValue, gross)) {
        issues.push({ kind: 'expense_mismatch', id: e.id, date: e.date, description: e.description, amount: roundMoney(gross - lineValue), currency: 'GBP' })
        post(e.date, CODES.suspense, lineValue - gross, `${e.description}, differs from the bank line`, 'expense', e.id, party)
      }
    } else {
      post(e.date, CODES.directorLoan, -gross, `${e.description}, paid personally`, 'expense', e.id, party)
    }
  }

  // Supplier bills. Their bank payments post below, as lines explained to
  // Trade creditors.
  if (input.bills && input.bills.length > 0) {
    const billIds = new Set(input.bills.map((b) => b.id))
    const billPayments: BillPayment[] = liveLines
      .filter((l) => l.billId && billIds.has(l.billId) && l.direction === 'out')
      .map((l) => ({ billId: l.billId as string, lineId: l.id, date: l.date, amount: l.amount, currency: l.currency, amountGbp: gbp.get(l.id) ?? null }))
    for (const bill of input.bills) {
      for (const p of billPostings(bill, billPayments, input.vatRegistered)) {
        const code = known.has(p.code) ? p.code : CODES.suspense
        if (code !== p.code) {
          issues.push({ kind: 'unknown_account', id: bill.id, date: bill.issueDate, description: p.description, amount: bill.net + bill.vat, currency: bill.currency })
        }
        post(p.date, code, p.amount, p.description, 'bill', bill.id, bill.supplier || undefined)
      }
    }
  }

  // Bank lines, and their fees.
  for (const line of liveLines) {
    const value = gbp.get(line.id)
    if (value == null) continue
    const bank = bankCode(line)
    if (bank === CODES.unknownBank) {
      issues.push({ kind: 'unknown_bank', id: line.id, date: line.date, description: line.description, amount: line.amount, currency: line.currency })
    }
    if (line.fee > 0) {
      const feeGbp = line.currency === 'GBP' || line.amount === 0 ? line.fee : (line.fee * value) / line.amount
      post(line.date, CODES.bankCharges, feeGbp, `${line.description}, fee`, 'bank', line.id, line.description)
      post(line.date, bank, -feeGbp, `${line.description}, fee`, 'bank', line.id, line.description)
    }
    if (used.has(line.id)) continue
    const signed = line.direction === 'in' ? value : -value
    const contra = line.internal
      ? CODES.transfers
      : line.billId
        ? CODES.creditors
        : line.ledgerCode
        ? accountOr(line.ledgerCode, CODES.suspense, { id: line.id, date: line.date, description: line.description, amount: line.amount, currency: line.currency })
        : CODES.suspense
    post(line.date, bank, signed, line.description, 'bank', line.id, line.description)
    post(line.date, contra, -signed, line.description, 'bank', line.id, line.description)
  }

  // Foreign currency accounts: once an account is back to nil in its own
  // currency, whatever is left in pounds is an exchange gain or loss.
  const unconverted = new Set(issues.filter((i) => i.kind === 'unconverted').map((i) => i.id))
  const byAccount = new Map<string, LedgerBankLine[]>()
  for (const line of liveLines) {
    if (line.currency === 'GBP' || !line.accountExternalId) continue
    const list = byAccount.get(line.accountExternalId) ?? []
    list.push(line)
    byAccount.set(line.accountExternalId, list)
  }
  for (const [externalId, list] of byAccount) {
    if (list.some((l) => unconverted.has(l.id))) continue
    const code = bankCodes.get(externalId)
    if (!code) continue
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    let currencyBalance = 0
    let gbpBalance = 0
    let booked = 0
    list.forEach((line, i) => {
      const value = gbp.get(line.id) ?? 0
      const feeGbp = line.amount === 0 ? 0 : (line.fee * value) / line.amount
      currencyBalance += (line.direction === 'in' ? line.amount : -line.amount) - line.fee
      gbpBalance += (line.direction === 'in' ? value : -value) - feeGbp
      const nextSameDay = list[i + 1]?.date === line.date
      if (!nextSameDay && near(currencyBalance, 0)) {
        const residue = roundMoney(gbpBalance - booked)
        if (residue !== 0) {
          post(line.date, code, -residue, `${line.currency} account back to nil, exchange difference`, 'currency', `${externalId}:${line.date}`)
          post(line.date, CODES.currency, residue, `${line.currency} account back to nil, exchange difference`, 'currency', `${externalId}:${line.date}`)
          booked = roundMoney(booked + residue)
        }
      }
    })
  }

  // Fixed assets and period adjustments.
  for (const asset of input.fixedAssets ?? []) {
    for (const p of assetPostings(asset)) post(p.date, known.has(p.code) ? p.code : CODES.suspense, p.amount, p.description, 'asset', asset.id)
  }
  for (const adj of input.adjustments ?? []) {
    for (const p of adjustmentPostings(adj)) post(p.date, known.has(p.code) ? p.code : CODES.suspense, p.amount, p.description, 'adjustment', adj.id)
  }

  // Manual journals.
  for (const j of input.journals) {
    for (const l of j.lines) {
      const code = known.has(l.accountCode) ? l.accountCode : CODES.suspense
      post(j.date, code, l.debit - l.credit, l.description || j.description, 'journal', j.id)
    }
  }

  postings.sort((a, b) => a.date.localeCompare(b.date))
  return { postings, issues, bankCodes }
}

// ── Pound values for foreign lines ───────────────────────

interface Rate {
  date: string
  rate: number
}

/** GBP per unit of each currency, from exchange legs that carry a pound amount. */
export function exchangeRates(lines: LedgerBankLine[]): Map<string, Rate[]> {
  const out = new Map<string, Rate[]>()
  for (const l of lines) {
    if (l.currency === 'GBP' || l.amount <= 0) continue
    if (l.billCurrency !== 'GBP' || !l.billAmount) continue
    const list = out.get(l.currency) ?? []
    list.push({ date: l.date, rate: l.billAmount / l.amount })
    out.set(l.currency, list)
  }
  return out
}

export function lineValueGbp(
  line: LedgerBankLine,
  payment: LedgerPayment | undefined,
  invoices: Map<string, LedgerInvoice>,
  rates: Map<string, Rate[]>
): { amount: number | null; estimated: boolean } {
  if (line.currency === 'GBP') return { amount: line.amount, estimated: false }
  if (line.amountGbp != null) return { amount: line.amountGbp, estimated: false }
  if (line.billCurrency === 'GBP' && line.billAmount != null) return { amount: line.billAmount, estimated: false }
  const inv = payment ? invoices.get(payment.invoiceId) : undefined
  if (inv && inv.currency === line.currency && inv.fxRateToGbp > 0 && inv.fxRateToGbp !== 1) {
    return { amount: roundMoney(line.amount * inv.fxRateToGbp), estimated: false }
  }
  const list = rates.get(line.currency)
  if (list && list.length > 0) {
    const when = Date.parse(line.date)
    const nearest = list.reduce((best, r) => (Math.abs(Date.parse(r.date) - when) < Math.abs(Date.parse(best.date) - when) ? r : best))
    return { amount: roundMoney(line.amount * nearest.rate), estimated: true }
  }
  return { amount: null, estimated: false }
}

// ── Financial year ───────────────────────────────────────

export interface YearEnd {
  month: number
  day: number
}

const pad = (n: number) => String(n).padStart(2, '0')
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

function yearEndIn(year: number, ye: YearEnd): string {
  return `${year}-${pad(ye.month)}-${pad(Math.min(ye.day, daysIn(year, ye.month)))}`
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The financial year containing a date. */
export function financialYear(date: string, ye: YearEnd): { start: string; end: string } {
  const year = Number(date.slice(0, 4))
  const end = date <= yearEndIn(year, ye) ? yearEndIn(year, ye) : yearEndIn(year + 1, ye)
  const endYear = Number(end.slice(0, 4))
  return { start: addDays(yearEndIn(endYear - 1, ye), 1), end }
}

// ── Reports ──────────────────────────────────────────────

const isPnl = (type: AccountType) => type === 'income' || type === 'expense'

export interface Balance {
  account: LedgerAccount
  /** Positive is a debit balance. */
  balance: number
}

/**
 * Balances at a date. Balance sheet accounts are cumulative. Income and
 * expense accounts run from the start of the financial year, and everything
 * before it is rolled into retained earnings.
 */
export function trialBalance(ledger: Ledger, accounts: LedgerAccount[], asAt: string, ye: YearEnd): Balance[] {
  const fyStart = financialYear(asAt, ye).start
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const totals = new Map<string, number>()
  const add = (code: string, amount: number) => totals.set(code, (totals.get(code) ?? 0) + amount)
  for (const p of ledger.postings) {
    if (p.date > asAt) continue
    const account = byCode.get(p.code)
    if (!account) continue
    if (isPnl(account.type) && p.date < fyStart) add(CODES.retainedEarnings, p.amount)
    else add(p.code, p.amount)
  }
  return accounts
    .map((account) => ({ account, balance: roundMoney(totals.get(account.code) ?? 0) }))
    .filter((b) => b.balance !== 0)
}

export interface BalanceSheetSection {
  label: string
  lines: Array<{ code: string; name: string; amount: number }>
  total: number
}

export interface BalanceSheet {
  asAt: string
  fixedAssets: BalanceSheetSection
  currentAssets: BalanceSheetSection
  currentLiabilities: BalanceSheetSection
  netCurrentAssets: number
  longTermLiabilities: BalanceSheetSection
  netAssets: number
  equity: BalanceSheetSection
  profitForYear: number
  totalEquity: number
  /** Net assets less equity. Nil when the books balance. */
  difference: number
}

/** A balance sheet in the UK small company layout. Liabilities and equity are shown as positive numbers. */
export function balanceSheet(ledger: Ledger, accounts: LedgerAccount[], asAt: string, ye: YearEnd): BalanceSheet {
  const tb = trialBalance(ledger, accounts, asAt, ye)
  const section = (label: string, pick: (a: LedgerAccount) => boolean, sign: 1 | -1): BalanceSheetSection => {
    const lines = tb
      .filter((b) => pick(b.account))
      .map((b) => ({ code: b.account.code, name: b.account.name, amount: roundMoney(b.balance * sign) }))
    return { label, lines, total: roundMoney(lines.reduce((s, l) => s + l.amount, 0)) }
  }
  const fixedAssets = section('Fixed assets', (a) => a.type === 'asset' && a.subtype === 'fixed_asset', 1)
  const currentAssets = section('Current assets', (a) => a.type === 'asset' && a.subtype !== 'fixed_asset', 1)
  const currentLiabilities = section('Creditors due within one year', (a) => a.type === 'liability' && a.subtype !== 'long_term_liability', -1)
  const longTermLiabilities = section('Creditors due after one year', (a) => a.type === 'liability' && a.subtype === 'long_term_liability', -1)
  const equity = section('Capital and reserves', (a) => a.type === 'equity', -1)
  const profitForYear = roundMoney(-tb.filter((b) => isPnl(b.account.type)).reduce((s, b) => s + b.balance, 0))
  const netCurrentAssets = roundMoney(currentAssets.total - currentLiabilities.total)
  const netAssets = roundMoney(fixedAssets.total + netCurrentAssets - longTermLiabilities.total)
  const totalEquity = roundMoney(equity.total + profitForYear)
  return {
    asAt,
    fixedAssets,
    currentAssets,
    currentLiabilities,
    netCurrentAssets,
    longTermLiabilities,
    netAssets,
    equity,
    profitForYear,
    totalEquity,
    difference: roundMoney(netAssets - totalEquity),
  }
}

export interface LedgerProfitAndLoss {
  from: string
  to: string
  sections: Array<{ subtype: string; label: string; lines: Array<{ code: string; name: string; amount: number }>; total: number }>
  income: number
  costs: number
  profit: number
}

/** Profit and loss by nominal account for a period. Income and costs are positive. */
export function ledgerProfitAndLoss(ledger: Ledger, accounts: LedgerAccount[], from: string, to: string): LedgerProfitAndLoss {
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const totals = new Map<string, number>()
  for (const p of ledger.postings) {
    if (p.date < from || p.date > to) continue
    const a = byCode.get(p.code)
    if (!a || !isPnl(a.type)) continue
    totals.set(a.code, (totals.get(a.code) ?? 0) + p.amount)
  }
  const order = ['sales', 'other_income', 'cost_of_sales', 'overhead', 'staff', 'tax']
  const sections = order
    .map((subtype) => {
      const lines = accounts
        .filter((a) => a.subtype === subtype && totals.has(a.code))
        .map((a) => ({ code: a.code, name: a.name, amount: roundMoney(a.type === 'income' ? -(totals.get(a.code) ?? 0) : totals.get(a.code) ?? 0) }))
        .filter((l) => l.amount !== 0)
      return { subtype, label: SUBTYPE_LABELS[subtype] ?? subtype, lines, total: roundMoney(lines.reduce((s, l) => s + l.amount, 0)) }
    })
    .filter((s) => s.lines.length > 0)
  const income = roundMoney(sections.filter((s) => s.subtype === 'sales' || s.subtype === 'other_income').reduce((s, x) => s + x.total, 0))
  const costs = roundMoney(sections.filter((s) => s.subtype !== 'sales' && s.subtype !== 'other_income').reduce((s, x) => s + x.total, 0))
  return { from, to, sections, income, costs, profit: roundMoney(income - costs) }
}

export interface AccountStatement {
  opening: number
  lines: Array<Posting & { balance: number }>
  closing: number
  debits: number
  credits: number
}

/** Every posting to one account in a period, with a running balance (positive is a debit). */
export function accountStatement(ledger: Ledger, account: LedgerAccount, from: string, to: string, ye: YearEnd): AccountStatement {
  // An income or expense account opens each financial year at nil.
  const floor = isPnl(account.type) ? financialYear(from, ye).start : ''
  let opening = 0
  const lines: AccountStatement['lines'] = []
  let running = 0
  let debits = 0
  let credits = 0
  for (const p of ledger.postings) {
    if (p.code !== account.code || p.date > to) continue
    if (p.date < from) {
      if (p.date >= floor) opening += p.amount
      continue
    }
    if (lines.length === 0) running = opening
    running += p.amount
    if (p.amount > 0) debits += p.amount
    else credits -= p.amount
    lines.push({ ...p, balance: roundMoney(running) })
  }
  opening = roundMoney(opening)
  return { opening, lines, closing: lines.length > 0 ? roundMoney(running) : opening, debits: roundMoney(debits), credits: roundMoney(credits) }
}

/** Sum of all postings. Nil when every entry balances. */
export function ledgerImbalance(ledger: Ledger): number {
  return roundMoney(ledger.postings.reduce((s, p) => s + p.amount, 0))
}
