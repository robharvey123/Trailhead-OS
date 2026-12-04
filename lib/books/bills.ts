// Supplier bills, aged debtors and creditors, and the 13 week cash forecast.
// Pure: records in, figures out. No IO.
//
// A bill posts on its issue date:
//   Dr the cost account (net, plus VAT when not VAT registered)
//   Dr VAT (when registered)
//   Cr Trade creditors (the total)
// Paying it from the bank explains the bank line to Trade creditors, so the
// line posts Dr Trade creditors, Cr bank. A bill a director paid personally
// posts Dr Trade creditors, Cr their loan account on the day they paid.

import { roundMoney } from '@/lib/types'

export interface Bill {
  id: string
  supplier: string
  reference: string | null
  description: string | null
  issueDate: string
  dueDate: string
  currency: string
  fxRateToGbp: number
  net: number
  vat: number
  ledgerCode: string
  paidPersonallyOn: string | null
  paidPersonallyCode: string | null
  void: boolean
}

/** A bank line that pays a bill. */
export interface BillPayment {
  billId: string
  lineId: string
  date: string
  /** In the line's currency. */
  amount: number
  currency: string
  /** Pound value of the line, when known. */
  amountGbp: number | null
}

export type BillStatus = 'void' | 'paid' | 'part_paid' | 'overdue' | 'due'

export interface BillState {
  bill: Bill
  total: number
  totalGbp: number
  /** Paid so far, in the bill's currency. */
  paid: number
  outstanding: number
  outstandingGbp: number
  status: BillStatus
  /** Days past the due date, 0 when not yet due. */
  daysOverdue: number
  payments: BillPayment[]
}

export const BILL_STATUS_LABELS: Record<BillStatus, string> = {
  void: 'Void',
  paid: 'Paid',
  part_paid: 'Part paid',
  overdue: 'Overdue',
  due: 'Due',
}

const TOLERANCE = 0.005

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function billTotal(bill: Pick<Bill, 'net' | 'vat'>): number {
  return roundMoney(bill.net + bill.vat)
}

/** A payment's value in the bill's currency. */
function paidInBillCurrency(bill: Bill, p: BillPayment): number {
  if (p.currency === bill.currency) return p.amount
  if (p.amountGbp != null && bill.fxRateToGbp > 0) return roundMoney(p.amountGbp / bill.fxRateToGbp)
  if (p.currency === 'GBP' && bill.fxRateToGbp > 0) return roundMoney(p.amount / bill.fxRateToGbp)
  return 0
}

export function billState(bill: Bill, payments: BillPayment[], asAt: string): BillState {
  const total = billTotal(bill)
  const mine = payments.filter((p) => p.billId === bill.id)
  const paid = bill.paidPersonallyOn ? total : roundMoney(mine.reduce((s, p) => s + paidInBillCurrency(bill, p), 0))
  const outstanding = bill.void ? 0 : roundMoney(Math.max(0, total - paid))
  const daysOverdue = Math.max(0, daysBetween(bill.dueDate, asAt))
  let status: BillStatus
  if (bill.void) status = 'void'
  else if (outstanding <= TOLERANCE) status = 'paid'
  else if (paid > TOLERANCE) status = 'part_paid'
  else status = daysOverdue > 0 ? 'overdue' : 'due'
  return {
    bill,
    total,
    totalGbp: roundMoney(total * bill.fxRateToGbp),
    paid,
    outstanding,
    outstandingGbp: roundMoney(outstanding * bill.fxRateToGbp),
    status,
    daysOverdue: outstanding > TOLERANCE ? daysOverdue : 0,
    payments: mine,
  }
}

// ── Ledger postings ──────────────────────────────────────

export interface BillPosting {
  date: string
  code: string
  /** Positive is a debit. */
  amount: number
  description: string
  id: string
}

export const BILL_CODES = {
  creditors: '2100',
  vat: '2200',
  directorLoan: '2500',
  currency: '6950',
} as const

export function billLabel(bill: Pick<Bill, 'supplier' | 'reference'>): string {
  return `Bill${bill.reference ? ` ${bill.reference}` : ''}, ${bill.supplier}`
}

/**
 * Postings for a bill: the purchase, a personal payment, and the exchange
 * difference once a foreign bill is fully paid from the bank. Bank payments
 * themselves are posted from the bank line (explained to Trade creditors).
 */
export function billPostings(bill: Bill, payments: BillPayment[], vatRegistered: boolean): BillPosting[] {
  if (bill.void) return []
  const out: BillPosting[] = []
  const label = billLabel(bill)
  const fx = bill.fxRateToGbp > 0 ? bill.fxRateToGbp : 1
  const totalGbp = roundMoney(billTotal(bill) * fx)
  const vatGbp = vatRegistered ? roundMoney(bill.vat * fx) : 0
  const push = (date: string, code: string, amount: number, description: string) => {
    const value = roundMoney(amount)
    if (value !== 0) out.push({ date, code, amount: value, description, id: bill.id })
  }
  push(bill.issueDate, bill.ledgerCode, totalGbp - vatGbp, label)
  push(bill.issueDate, BILL_CODES.vat, vatGbp, label)
  push(bill.issueDate, BILL_CODES.creditors, -totalGbp, label)

  if (bill.paidPersonallyOn) {
    const loan = bill.paidPersonallyCode || BILL_CODES.directorLoan
    push(bill.paidPersonallyOn, BILL_CODES.creditors, totalGbp, `${label}, paid personally`)
    push(bill.paidPersonallyOn, loan, -totalGbp, `${label}, paid personally`)
    return out
  }

  // A foreign bill paid in full from the bank: whatever the payments were
  // worth in pounds against the bill's booked value is an exchange difference.
  if (bill.currency !== 'GBP') {
    const mine = payments.filter((p) => p.billId === bill.id)
    const paid = mine.reduce((s, p) => s + paidInBillCurrency(bill, p), 0)
    const paidGbp = mine.reduce((s, p) => s + (p.amountGbp ?? (p.currency === 'GBP' ? p.amount : roundMoney(p.amount * fx))), 0)
    if (mine.length > 0 && Math.abs(paid - billTotal(bill)) <= 0.01) {
      const last = mine.reduce((a, b) => (a.date >= b.date ? a : b))
      const diff = roundMoney(paidGbp - totalGbp)
      push(last.date, BILL_CODES.creditors, -diff, `${label}, exchange difference`)
      push(last.date, BILL_CODES.currency, diff, `${label}, exchange difference`)
    }
  }
  return out
}

// ── Ageing ───────────────────────────────────────────────

export const AGE_BUCKETS = [
  { key: 'current', label: 'Not yet due' },
  { key: 'd30', label: '1 to 30 days' },
  { key: 'd60', label: '31 to 60 days' },
  { key: 'd90', label: '61 to 90 days' },
  { key: 'older', label: 'Over 90 days' },
] as const

export type AgeBucket = (typeof AGE_BUCKETS)[number]['key']

export function ageBucket(daysOverdue: number): AgeBucket {
  if (daysOverdue <= 0) return 'current'
  if (daysOverdue <= 30) return 'd30'
  if (daysOverdue <= 60) return 'd60'
  if (daysOverdue <= 90) return 'd90'
  return 'older'
}

export interface AgedItem {
  id: string
  party: string
  reference: string
  dueDate: string
  currency: string
  outstanding: number
  outstandingGbp: number
  href: string
}

export interface AgedParty {
  party: string
  buckets: Record<AgeBucket, number>
  total: number
  items: Array<AgedItem & { daysOverdue: number; bucket: AgeBucket }>
}

export interface AgedReport {
  asAt: string
  parties: AgedParty[]
  totals: Record<AgeBucket, number>
  total: number
}

const emptyBuckets = (): Record<AgeBucket, number> => ({ current: 0, d30: 0, d60: 0, d90: 0, older: 0 })

/** Outstanding amounts by party and by how far past due they are, in pounds. */
export function agedReport(items: AgedItem[], asAt: string): AgedReport {
  const byParty = new Map<string, AgedParty>()
  const totals = emptyBuckets()
  for (const item of items) {
    if (item.outstandingGbp <= TOLERANCE) continue
    const daysOverdue = Math.max(0, daysBetween(item.dueDate, asAt))
    const bucket = ageBucket(daysOverdue)
    const name = item.party.trim() || 'Unnamed'
    const party = byParty.get(name) ?? { party: name, buckets: emptyBuckets(), total: 0, items: [] }
    party.buckets[bucket] = roundMoney(party.buckets[bucket] + item.outstandingGbp)
    party.total = roundMoney(party.total + item.outstandingGbp)
    party.items.push({ ...item, daysOverdue, bucket })
    byParty.set(name, party)
    totals[bucket] = roundMoney(totals[bucket] + item.outstandingGbp)
  }
  const parties = [...byParty.values()].sort((a, b) => b.total - a.total)
  for (const p of parties) p.items.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  return { asAt, parties, totals, total: roundMoney(Object.values(totals).reduce((s, v) => s + v, 0)) }
}

// ── Cash forecast ────────────────────────────────────────

export interface ForecastFlow {
  date: string
  label: string
  amountGbp: number
  href?: string
}

export interface ForecastWeek {
  start: string
  end: string
  opening: number
  receipts: number
  billsDue: number
  regular: number
  closing: number
  receiptItems: ForecastFlow[]
  billItems: ForecastFlow[]
}

export interface CashForecast {
  asAt: string
  openingCash: number
  weeklyRegular: number
  weeks: ForecastWeek[]
  lowest: { week: string; balance: number }
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The Monday on or before a date. */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7
  return addDays(date, -dow)
}

/**
 * Average weekly spend on running costs over the weeks before a date. Pass the
 * pound value of each cost paid from the bank (expenses and lines explained
 * to a cost account). Bill payments are left out by the caller: open bills are
 * forecast one by one.
 */
export function averageWeeklySpend(costs: Array<{ date: string; amountGbp: number }>, asAt: string, weeks = 12): number {
  const from = addDays(asAt, -weeks * 7)
  const sum = costs.filter((c) => c.date > from && c.date <= asAt).reduce((s, c) => s + c.amountGbp, 0)
  return roundMoney(sum / weeks)
}

/**
 * Thirteen weeks of cash: today's bank balances, plus open invoices on their
 * due dates, less open bills on theirs, less the average weekly running
 * costs. Anything already overdue lands in the first week.
 */
export function cashForecast(input: {
  asAt: string
  openingCash: number
  receipts: ForecastFlow[]
  bills: ForecastFlow[]
  weeklyRegular: number
  weeks?: number
}): CashForecast {
  const count = input.weeks ?? 13
  const first = weekStart(input.asAt)
  const weeks: ForecastWeek[] = []
  let balance = roundMoney(input.openingCash)
  let lowest = { week: first, balance }
  for (let i = 0; i < count; i++) {
    const start = addDays(first, i * 7)
    const end = addDays(start, 6)
    const inWeek = (f: ForecastFlow) => (i === 0 ? f.date <= end : f.date >= start && f.date <= end)
    const receiptItems = input.receipts.filter(inWeek).sort((a, b) => a.date.localeCompare(b.date))
    const billItems = input.bills.filter(inWeek).sort((a, b) => a.date.localeCompare(b.date))
    const receipts = roundMoney(receiptItems.reduce((s, f) => s + f.amountGbp, 0))
    const billsDue = roundMoney(billItems.reduce((s, f) => s + f.amountGbp, 0))
    // The first week only carries the days still to come.
    const share = i === 0 ? Math.max(0, daysBetween(input.asAt, end) + 1) / 7 : 1
    const regular = roundMoney(input.weeklyRegular * share)
    const opening = balance
    balance = roundMoney(opening + receipts - billsDue - regular)
    weeks.push({ start, end, opening, receipts, billsDue, regular, closing: balance, receiptItems, billItems })
    if (balance < lowest.balance) lowest = { week: start, balance }
  }
  return { asAt: input.asAt, openingCash: roundMoney(input.openingCash), weeklyRegular: input.weeklyRegular, weeks, lowest }
}

// ── Input ────────────────────────────────────────────────

export interface BillInput {
  supplier: string
  reference: string | null
  description: string | null
  issue_date: string
  due_date: string
  currency: string
  fx_rate_to_gbp: number
  net: number
  vat: number
  ledger_account_code: string
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Checks a bill from a form. Due date defaults to 30 days after issue. */
export function parseBillInput(body: Record<string, unknown>): { ok: true; bill: BillInput } | { ok: false; error: string } {
  const supplier = text(body.supplier, 120)
  if (!supplier) return { ok: false, error: 'Enter the supplier' }
  if (!isDate(body.issue_date)) return { ok: false, error: 'Enter the bill date' }
  const due = body.due_date === undefined || body.due_date === '' || body.due_date === null ? addDays(body.issue_date, 30) : body.due_date
  if (!isDate(due)) return { ok: false, error: 'Enter a valid due date' }
  if (due < body.issue_date) return { ok: false, error: 'The due date cannot be before the bill date' }
  const currency = typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency.toUpperCase()) ? body.currency.toUpperCase() : 'GBP'
  const fx = currency === 'GBP' ? 1 : Number(body.fx_rate_to_gbp)
  if (!Number.isFinite(fx) || fx <= 0) return { ok: false, error: 'Enter the exchange rate to pounds' }
  const net = Number(body.net)
  const vat = body.vat === undefined || body.vat === '' ? 0 : Number(body.vat)
  if (!Number.isFinite(net) || net < 0) return { ok: false, error: 'Enter the net amount' }
  if (!Number.isFinite(vat) || vat < 0) return { ok: false, error: 'VAT must be zero or more' }
  if (net + vat <= 0) return { ok: false, error: 'The bill total must be more than zero' }
  const code = typeof body.ledger_account_code === 'string' ? body.ledger_account_code.trim() : ''
  if (!code) return { ok: false, error: 'Choose the cost account' }
  return {
    ok: true,
    bill: {
      supplier,
      reference: text(body.reference, 80),
      description: text(body.description, 300),
      issue_date: body.issue_date,
      due_date: due,
      currency,
      fx_rate_to_gbp: fx,
      net: roundMoney(net),
      vat: roundMoney(vat),
      ledger_account_code: code,
    },
  }
}
