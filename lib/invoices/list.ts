// Pure view-model for the invoice list: one row per invoice and the summary
// cards. No IO, so it is unit tested. Money is never added across
// currencies: totals are kept per currency, with a GBP equivalent at each
// invoice's stored rate shown separately.

import { calculateTotals, roundMoney, type Invoice, type InvoicePaymentMethod } from '@/lib/types'
import { daysBetween, formatInvoiceDate } from '@/lib/invoices/schedule'

export type ListStage = 'draft' | 'awaiting' | 'overdue' | 'paid' | 'cancelled'

export interface ListPayment {
  invoice_id: string
  amount: number
  currency: string
  paid_on: string
  method: InvoicePaymentMethod | null
}

export interface ListEvent {
  invoice_id: string
  type: string
  stage: string | null
  created_at: string
}

export interface InvoiceRow {
  id: string
  number: string
  client: string | null
  clientSub: string | null
  accountId: string | null
  currency: string
  total: number
  balance: number
  paid: number
  /** GBP equivalent of the balance (or total when paid), at the invoice's stored rate. Null for GBP. */
  gbpEquivalent: number | null
  stage: ListStage
  statusLabel: string
  issueDate: string
  issueLabel: string
  dueDate: string | null
  dueLabel: string
  dueNote: string | null
  dueTone: 'late' | 'soon' | 'normal'
  activity: string
  hasLink: boolean
  views: number
  autoReminders: boolean
  recipients: string[]
  sortKey: string
}

export type CurrencyAmounts = Array<{ currency: string; amount: number }>

export interface InvoiceKpis {
  outstanding: CurrencyAmounts
  outstandingGbp: number
  outstandingCount: number
  overdue: CurrencyAmounts
  overdueCount: number
  oldestOverdueDays: number
  paid90: CurrencyAmounts
  paid90Count: number
  avgDaysToPay: number | null
  avgSample: number
}

const METHOD_LABEL: Record<InvoicePaymentMethod, string> = {
  bank_transfer: 'Bank transfer',
  stripe: 'Card · Stripe',
  card: 'Card · Revolut',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
  direct_debit: 'Direct Debit',
  paypal: 'PayPal',
}

function shortDate(iso: string): string {
  return formatInvoiceDate(iso).replace(/ \d{4}$/, '')
}

function addTo(map: Map<string, number>, currency: string, amount: number) {
  map.set(currency, roundMoney((map.get(currency) ?? 0) + amount))
}

/** GBP first, then the rest alphabetically. Zero amounts dropped. */
export function sortCurrencies(map: Map<string, number>): CurrencyAmounts {
  return [...map.entries()]
    .filter(([, amount]) => Math.abs(amount) > 0.005)
    .sort(([a], [b]) => (a === 'GBP' ? -1 : b === 'GBP' ? 1 : a.localeCompare(b)))
    .map(([currency, amount]) => ({ currency, amount }))
}

export function stageOf(invoice: Pick<Invoice, 'status' | 'due_date'>, balance: number, today: string): ListStage {
  if (invoice.status === 'draft') return 'draft'
  if (invoice.status === 'cancelled') return 'cancelled'
  if (invoice.status === 'paid' || balance <= 0.005) return 'paid'
  if (invoice.status === 'overdue' || (invoice.due_date && invoice.due_date < today)) return 'overdue'
  return 'awaiting'
}

export function buildInvoiceRows(input: {
  invoices: Invoice[]
  payments: ListPayment[]
  events: ListEvent[]
  names: Map<string, { client: string | null; sub: string | null; email: string | null }>
  today: string
}): InvoiceRow[] {
  const paymentsBy = new Map<string, ListPayment[]>()
  for (const p of input.payments) paymentsBy.set(p.invoice_id, [...(paymentsBy.get(p.invoice_id) ?? []), p])
  const eventsBy = new Map<string, ListEvent[]>()
  for (const e of input.events) eventsBy.set(e.invoice_id, [...(eventsBy.get(e.invoice_id) ?? []), e])

  return input.invoices.map((invoice) => {
    const currency = invoice.currency ?? 'GBP'
    const total = roundMoney(calculateTotals(invoice.line_items ?? [], invoice.vat_rate).total)
    const payments = paymentsBy.get(invoice.id) ?? []
    const paid = roundMoney(payments.reduce((s, p) => s + p.amount, 0))
    const balance = Math.max(roundMoney(total - paid), 0)
    const stage = stageOf(invoice, balance, input.today)
    const names = input.names.get(invoice.id) ?? { client: null, sub: null, email: null }
    const lastPaid = payments.reduce<ListPayment | null>((m, p) => (!m || p.paid_on > m.paid_on ? p : m), null)

    let statusLabel: string
    switch (stage) {
      case 'draft':
        statusLabel = 'Draft'
        break
      case 'cancelled':
        statusLabel = 'Cancelled'
        break
      case 'paid':
        statusLabel = lastPaid ? `Paid ${shortDate(lastPaid.paid_on)}` : 'Paid'
        break
      case 'overdue':
        statusLabel = paid > 0 ? 'Overdue, part paid' : 'Overdue'
        break
      default:
        statusLabel = paid > 0 ? 'Part paid' : invoice.view_count ? 'Viewed' : 'Sent'
    }

    let dueNote: string | null = null
    let dueTone: InvoiceRow['dueTone'] = 'normal'
    if (invoice.due_date && (stage === 'awaiting' || stage === 'overdue')) {
      const d = daysBetween(input.today, invoice.due_date)
      if (d < 0) {
        dueNote = `${-d} day${d === -1 ? '' : 's'} late`
        dueTone = 'late'
      } else if (d === 0) {
        dueNote = 'Due today'
        dueTone = 'soon'
      } else {
        dueNote = `in ${d} day${d === 1 ? '' : 's'}`
        dueTone = d <= 3 ? 'soon' : 'normal'
      }
    }

    const events = (eventsBy.get(invoice.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at))
    const lastReminder = events.find((e) => e.type === 'reminder')
    const lastSent = events.find((e) => e.type === 'sent')
    const bits: string[] = []
    if (stage === 'paid' && lastPaid) {
      bits.push(lastPaid.method ? METHOD_LABEL[lastPaid.method] : 'Payment recorded')
    } else if (stage === 'draft') {
      bits.push(`Created ${shortDate(invoice.created_at ?? invoice.issue_date)}`)
    } else if (stage !== 'cancelled') {
      const views = invoice.view_count ?? 0
      if (views > 0) bits.push(`Viewed${views > 1 ? ` ${views}x` : ''}`)
      else if (invoice.public_token) bits.push('Not opened')
      if (lastReminder) bits.push(`reminder ${shortDate(lastReminder.created_at)}`)
      else if (lastSent) bits.push(`emailed ${shortDate(lastSent.created_at)}`)
      else if (!invoice.public_token) bits.push(invoice.sent_at ? `Marked sent ${shortDate(invoice.sent_at)}` : 'Sent outside the OS')
      if (paid > 0) bits.push(`${METHOD_LABEL[lastPaid?.method ?? 'other'].toLowerCase()} part payment`)
    }
    const activity = bits.length ? bits.join(' · ').replace(/^./, (c) => c.toUpperCase()) : ''

    const fx = invoice.fx_rate_to_gbp ?? 1
    const recipients = (invoice.sent_to ?? []).length > 0 ? invoice.sent_to! : [invoice.bill_to_email ?? names.email].filter((e): e is string => Boolean(e))

    return {
      id: invoice.id,
      number: invoice.invoice_number,
      client: names.client,
      clientSub: names.sub,
      accountId: invoice.account_id,
      currency,
      total,
      balance,
      paid,
      gbpEquivalent: currency === 'GBP' ? null : roundMoney((stage === 'paid' ? total : balance) * fx),
      stage,
      statusLabel,
      issueDate: invoice.issue_date,
      issueLabel: formatInvoiceDate(invoice.issue_date),
      dueDate: invoice.due_date,
      dueLabel: invoice.due_date ? shortDate(invoice.due_date) : 'No due date',
      dueNote,
      dueTone,
      activity,
      hasLink: Boolean(invoice.public_token),
      views: invoice.view_count ?? 0,
      autoReminders: Boolean(invoice.auto_reminders),
      recipients,
      sortKey: `${invoice.issue_date}|${invoice.invoice_number}`,
    }
  })
}

export function buildKpis(input: { invoices: Invoice[]; rows: InvoiceRow[]; payments: ListPayment[]; today: string }): InvoiceKpis {
  const outstanding = new Map<string, number>()
  const overdue = new Map<string, number>()
  let outstandingGbp = 0
  let outstandingCount = 0
  let overdueCount = 0
  let oldestOverdueDays = 0
  const byId = new Map(input.invoices.map((i) => [i.id, i]))

  for (const row of input.rows) {
    if (row.stage !== 'awaiting' && row.stage !== 'overdue') continue
    addTo(outstanding, row.currency, row.balance)
    outstandingGbp += row.gbpEquivalent ?? row.balance
    outstandingCount += 1
    if (row.stage === 'overdue') {
      addTo(overdue, row.currency, row.balance)
      overdueCount += 1
      if (row.dueDate) oldestOverdueDays = Math.max(oldestOverdueDays, daysBetween(row.dueDate, input.today))
    }
  }

  const cutoff = new Date(`${input.today}T12:00:00Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - 90)
  const since = cutoff.toISOString().slice(0, 10)
  const paid90 = new Map<string, number>()
  const paid90Invoices = new Set<string>()
  for (const p of input.payments) {
    const inv = byId.get(p.invoice_id)
    if (!inv || inv.status === 'cancelled' || p.paid_on < since) continue
    addTo(paid90, p.currency || inv.currency || 'GBP', p.amount)
    paid90Invoices.add(p.invoice_id)
  }

  // Average days from issue to settlement over the last 10 settled invoices.
  const settled = input.rows
    .filter((r) => r.stage === 'paid')
    .map((r) => {
      const last = input.payments.filter((p) => p.invoice_id === r.id).reduce<string | null>((m, p) => (!m || p.paid_on > m ? p.paid_on : m), null)
      return last ? { days: Math.max(daysBetween(r.issueDate, last), 0), on: last } : null
    })
    .filter((x): x is { days: number; on: string } => x !== null)
    .sort((a, b) => b.on.localeCompare(a.on))
    .slice(0, 10)

  return {
    outstanding: sortCurrencies(outstanding),
    outstandingGbp: roundMoney(outstandingGbp),
    outstandingCount,
    overdue: sortCurrencies(overdue),
    overdueCount,
    oldestOverdueDays,
    paid90: sortCurrencies(paid90),
    paid90Count: paid90Invoices.size,
    avgDaysToPay: settled.length ? Math.round(settled.reduce((s, x) => s + x.days, 0) / settled.length) : null,
    avgSample: settled.length,
  }
}
