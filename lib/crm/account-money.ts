// Account money: the invoices, income, costs and profit for one client account.
// Pure view-model, no IO, so it is unit tested. The loader is
// lib/db/account-money.ts.
//
// Rules, matching how Books counts the same documents:
//   Income   = net (ex VAT) of every issued invoice (sent, part paid, overdue,
//              paid), converted to GBP at the invoice's stored rate. Drafts and
//              cancelled invoices are left out.
//   Received = payments recorded against those invoices, in GBP.
//   Costs    = expenses (net of their VAT) and unvoided bills (net) tagged to
//              the account, one of its engagements or one of its projects.
//              Expenses in another currency have no stored rate, so they are
//              listed as unconverted rather than guessed.
//   Profit   = income minus costs. Time is not costed: Rob's own hours are not
//              a cash cost to the company.

import { calculateTotals, roundMoney, type InvoiceStatus, type LineItem } from '@/lib/types'
import { stageOf, type ListStage } from '@/lib/invoices/list'
import { isVatCode, vatFromGross } from '@/lib/books/books'

export interface MoneyInvoiceInput {
  id: string
  invoice_number: string
  status: InvoiceStatus
  issue_date: string
  due_date: string | null
  currency: string | null
  fx_rate_to_gbp: number | null
  line_items: LineItem[] | null
  vat_rate: number | null
  revision?: number | null
}

export interface MoneyPaymentInput {
  invoice_id: string
  amount: number
  paid_on: string
}

export interface MoneyExpenseInput {
  id: string
  date: string
  amount: number
  currency: string | null
  vat_code: string | null
  vat_amount: number | null
}

export interface MoneyBillInput {
  id: string
  issue_date: string
  net: number
  currency: string | null
  fx_rate_to_gbp: number | null
  void: boolean
}

export interface AccountInvoiceRow {
  id: string
  number: string
  currency: string
  total: number
  balance: number
  stage: ListStage
  statusLabel: string
  issueDate: string
  dueDate: string | null
}

export interface IncomePoint {
  /** YYYY-MM */
  month: string
  /** Net income invoiced in the month, GBP. */
  income: number
  /** Running total to the end of the month, GBP. */
  cumulative: number
}

export interface AccountMoney {
  invoices: AccountInvoiceRow[]
  /** Net invoiced to date, GBP, issued invoices only. */
  income: number
  /** Cash received against those invoices, GBP. */
  received: number
  /** Still owed on issued invoices (gross), GBP. */
  outstanding: number
  /** Of which past due, GBP. */
  overdue: number
  costs: number
  expenseCosts: number
  billCosts: number
  profit: number
  /** Profit / income, 0 to 1. Null with no income. */
  margin: number | null
  /** Net value of draft invoices, GBP: work raised but not yet sent. */
  drafted: number
  series: IncomePoint[]
  /** Expenses in a currency with no stored rate, left out of costs. */
  unconvertedExpenses: number
}

const ISSUED = new Set<InvoiceStatus>(['sent', 'part_paid', 'overdue', 'paid'])

const STAGE_LABEL: Record<ListStage, string> = {
  draft: 'Draft',
  awaiting: 'Due',
  overdue: 'Overdue',
  paid: 'Paid',
  cancelled: 'Cancelled',
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

export function buildAccountMoney(input: {
  invoices: MoneyInvoiceInput[]
  payments: MoneyPaymentInput[]
  expenses: MoneyExpenseInput[]
  bills: MoneyBillInput[]
  today: string
}): AccountMoney {
  const paidBy = new Map<string, number>()
  for (const p of input.payments) paidBy.set(p.invoice_id, roundMoney((paidBy.get(p.invoice_id) ?? 0) + (Number(p.amount) || 0)))

  let income = 0
  let received = 0
  let outstanding = 0
  let overdue = 0
  let drafted = 0
  const byMonth = new Map<string, number>()

  const rows: AccountInvoiceRow[] = input.invoices.map((inv) => {
    const currency = inv.currency ?? 'GBP'
    const fx = Number(inv.fx_rate_to_gbp) || 1
    const totals = calculateTotals(inv.line_items ?? [], Number(inv.vat_rate) || 0)
    const paid = paidBy.get(inv.id) ?? 0
    const balance = Math.max(roundMoney(totals.total - paid), 0)
    const stage = stageOf({ status: inv.status, due_date: inv.due_date }, balance, input.today)

    if (ISSUED.has(inv.status)) {
      const net = roundMoney(totals.subtotal * fx)
      income = roundMoney(income + net)
      received = roundMoney(received + paid * fx)
      outstanding = roundMoney(outstanding + balance * fx)
      if (stage === 'overdue') overdue = roundMoney(overdue + balance * fx)
      const month = inv.issue_date.slice(0, 7)
      byMonth.set(month, roundMoney((byMonth.get(month) ?? 0) + net))
    } else if (inv.status === 'draft') {
      drafted = roundMoney(drafted + totals.subtotal * fx)
    }

    return {
      id: inv.id,
      number: inv.revision && inv.revision > 1 ? `${inv.invoice_number} rev ${inv.revision}` : inv.invoice_number,
      currency,
      total: totals.total,
      balance,
      stage,
      statusLabel: stage === 'awaiting' && paid > 0 ? 'Part paid' : STAGE_LABEL[stage],
      issueDate: inv.issue_date,
      dueDate: inv.due_date,
    }
  })
  rows.sort((a, b) => (a.issueDate === b.issueDate ? b.number.localeCompare(a.number) : b.issueDate.localeCompare(a.issueDate)))

  let expenseCosts = 0
  let unconvertedExpenses = 0
  for (const e of input.expenses) {
    const gross = Number(e.amount) || 0
    if ((e.currency ?? 'GBP') !== 'GBP') {
      unconvertedExpenses += 1
      continue
    }
    const code = isVatCode(e.vat_code) ? e.vat_code : null
    const vat = code === 'reverse_charge' ? 0 : e.vat_amount != null ? Number(e.vat_amount) : vatFromGross(gross, code)
    expenseCosts = roundMoney(expenseCosts + gross - vat)
  }

  let billCosts = 0
  for (const b of input.bills) {
    if (b.void) continue
    billCosts = roundMoney(billCosts + (Number(b.net) || 0) * (Number(b.fx_rate_to_gbp) || 1))
  }

  const costs = roundMoney(expenseCosts + billCosts)
  const profit = roundMoney(income - costs)

  const months = [...byMonth.keys()].sort()
  const series: IncomePoint[] = []
  if (months.length) {
    let running = 0
    for (const month of monthsBetween(months[0], input.today.slice(0, 7) > months[months.length - 1] ? input.today.slice(0, 7) : months[months.length - 1])) {
      const value = byMonth.get(month) ?? 0
      running = roundMoney(running + value)
      series.push({ month, income: value, cumulative: running })
    }
  }

  return {
    invoices: rows,
    income,
    received,
    outstanding,
    overdue,
    costs,
    expenseCosts,
    billCosts,
    profit,
    margin: income > 0 ? profit / income : null,
    drafted,
    series,
    unconvertedExpenses,
  }
}
