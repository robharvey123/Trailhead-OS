// Bank statement import: turn statement lines from any bank into bank feed
// rows, and work out which of them are already in the books. Pure, no IO.
//
// A statement has no transaction ids that survive across formats, so each row
// gets a key built from its date, direction, amount and its position among
// identical rows that day. Importing the same period twice, from a PDF or a
// CSV, lands on the same keys and adds nothing.

import Papa from 'papaparse'
import { suggestCategory } from '@/lib/revolut/normalise'
import type { ExpenseCategory } from '@/lib/types'

export interface StatementLine {
  /** YYYY-MM-DD */
  date: string
  type: string
  details: string
  direction: 'in' | 'out'
  amount: number
  balance: number | null
}

export interface ParsedStatement {
  /** Lower case provider key, e.g. tide. */
  provider: string
  bankName: string
  accountNumber: string | null
  currency: string
  /** Balance after the newest line, when the statement gives one. */
  closingBalance: number | null
  lines: StatementLine[]
}

export interface StatementBankRow {
  provider: string
  external_id: string
  leg_id: string
  account_external_id: string
  type: string
  state: 'completed'
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  description: string | null
  reference: string | null
  merchant_name: string | null
  internal: boolean
  occurred_at: string
  completed_at: string
  suggested_category: ExpenseCategory | null
  raw: { source: 'statement'; details: string; balance: number | null }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const toNumber = (s: string) => Number(s.replace(/[£$€,\s]/g, ''))

export function providerKey(bankName: string): string {
  return bankName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'statement'
}

const SYMBOL_CURRENCY: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' }

/** Transfers that stay inside the business: savings pots and currency conversions. */
const INTERNAL_TYPE = /own account|fx transfer|internal transfer|between accounts|pot transfer/i

/** Pull the parts out of a statement's free text details. */
export function readDetails(details: string): {
  description: string
  merchant: string | null
  reference: string | null
  fee: number
  billAmount: number | null
  billCurrency: string | null
} {
  let fee = 0
  let billAmount: number | null = null
  let billCurrency: string | null = null
  const feeMatch = /Fee \(£\):\s*([\d,]+\.\d{2})/.exec(details)
  if (feeMatch) fee = toNumber(feeMatch[1])
  const orig = /Orig\. Amt \(([$€£])\):\s*([\d,]+\.\d{2})/.exec(details)
  if (orig) {
    billAmount = toNumber(orig[2])
    billCurrency = SYMBOL_CURRENCY[orig[1]] ?? null
  }
  const parts = details
    .split('|')
    .map((p) => p.trim())
    .filter((p) => p && !/^(Orig\. Amt|Fee \(£\)|Tide Card:)/.test(p) && !/^\(includes fee/.test(p))
    .map((p) => p.replace(/,?\s*Fee \(£\):.*$/, '').replace(/Orig\. Amt.*$/, '').trim())
    .filter(Boolean)
  const description = parts.join(' ').replace(/\s+/g, ' ').trim()
  const ref = /ref:\s*(.+)$/i.exec(description)
  const name = description.split(/ \/ ref:| - /)[0]?.trim() || null
  return {
    description,
    merchant: name,
    reference: ref ? ref[1].trim() : null,
    fee,
    billAmount,
    billCurrency,
  }
}

/** Feed rows for a statement. Oldest first, so the keys count up through each day. */
export function toBankRows(statement: ParsedStatement): StatementBankRow[] {
  const account = statement.accountNumber ?? statement.provider
  const lines = [...statement.lines].sort((a, b) => a.date.localeCompare(b.date))
  const seen = new Map<string, number>()
  return lines.map((line) => {
    const amount = round2(Math.abs(line.amount))
    const base = `${line.date}:${line.direction}:${Math.round(amount * 100)}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    const d = readDetails(line.details)
    const isCard = /card/i.test(line.type)
    const isFee = /^fee$/i.test(line.type.trim())
    const at = `${line.date}T12:00:00.000Z`
    return {
      provider: statement.provider,
      external_id: `${account}:${base}:${n}`,
      leg_id: 'statement',
      account_external_id: account,
      type: line.type.trim().toLowerCase().replace(/\s+/g, '_'),
      state: 'completed' as const,
      direction: line.direction,
      amount,
      fee: d.fee,
      currency: statement.currency,
      bill_amount: d.billAmount,
      bill_currency: d.billCurrency,
      description: d.description || line.type,
      reference: d.reference,
      merchant_name: isCard ? d.merchant : null,
      internal: INTERNAL_TYPE.test(line.type),
      occurred_at: at,
      completed_at: at,
      suggested_category:
        line.direction === 'out' ? suggestCategory(null, d.merchant ?? d.description, isFee ? 'fee' : undefined) : null,
      raw: { source: 'statement' as const, details: line.details, balance: line.balance },
    }
  })
}

// ── CSV ──────────────────────────────────────────────────

const pick = (headers: string[], names: RegExp[]): string | null => {
  for (const re of names) {
    const hit = headers.find((h) => re.test(h.trim()))
    if (hit) return hit
  }
  return null
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }

/** Reads 2026-11-27, 27/11/2026, 27-11-26 and 27 Nov 2026. Day comes first, as UK banks write it. */
export function parseStatementDate(value: string): string | null {
  const v = value.trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/.exec(v)
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})/.exec(v)
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`
  return null
}

/**
 * A bank's CSV export. Column names differ by bank, so they are found by
 * meaning: a date, either one signed amount or separate paid in and paid out
 * columns, and whatever text describes the line.
 */
export function parseStatementCsv(text: string, bankName: string): ParsedStatement {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: true })
  const headers = parsed.meta.fields ?? []
  const dateCol = pick(headers, [/^date$/i, /transaction date/i, /completed date/i, /date/i])
  const amountCol = pick(headers, [/^amount$/i, /^amount \(/i, /^value$/i])
  const inCol = pick(headers, [/paid in/i, /money in/i, /^credit/i])
  const outCol = pick(headers, [/paid out/i, /money out/i, /^debit/i])
  const typeCol = pick(headers, [/transaction type/i, /^type$/i])
  const balanceCol = pick(headers, [/balance/i])
  const textCols = headers.filter((h) => /description|details|reference|counterparty|merchant|payee|^to$|^from$|^name$/i.test(h.trim()))
  if (!dateCol || (!amountCol && !inCol && !outCol)) {
    throw new Error('This CSV needs a date column and an amount column, or paid in and paid out columns.')
  }

  const lines: StatementLine[] = []
  for (const row of parsed.data) {
    const date = parseStatementDate(row[dateCol] ?? '')
    if (!date) continue
    let signed = NaN
    const paidIn = inCol ? toNumber(row[inCol] || '0') : 0
    const paidOut = outCol ? toNumber(row[outCol] || '0') : 0
    if (paidIn || paidOut) signed = Math.abs(paidIn) - Math.abs(paidOut)
    else if (amountCol && (row[amountCol] ?? '').trim()) signed = toNumber(row[amountCol])
    if (!Number.isFinite(signed) || signed === 0) continue
    const seenText = new Set<string>()
    const details = textCols
      .map((c) => (row[c] ?? '').trim())
      .filter((t) => t && !seenText.has(t) && seenText.add(t))
      .join(' | ')
    const balance = balanceCol && (row[balanceCol] ?? '').trim() ? toNumber(row[balanceCol]) : NaN
    lines.push({
      date,
      type: (typeCol && row[typeCol]?.trim()) || (signed > 0 ? 'Money in' : 'Money out'),
      details,
      direction: signed > 0 ? 'in' : 'out',
      amount: round2(Math.abs(signed)),
      balance: Number.isFinite(balance) ? balance : null,
    })
  }
  const newest = [...lines].sort((a, b) => b.date.localeCompare(a.date))[0]
  return {
    provider: providerKey(bankName),
    bankName: bankName.trim(),
    accountNumber: null,
    currency: 'GBP',
    closingBalance: newest?.balance ?? null,
    lines,
  }
}

// ── Linking to what is already in the books ──────────────

export interface LinkTx {
  key: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  date: string
  text: string
}
export interface LinkPayment {
  id: string
  invoice_id: string
  invoice_number: string
  paid_on: string
  amount: number
  currency: string
}
export interface LinkExpense {
  id: string
  date: string
  amount: number
  currency: string
  description: string
}
export interface LinkPlan {
  payments: Array<{ txKey: string; paymentId: string; invoiceId: string; invoiceNumber: string }>
  expenses: Array<{ txKey: string; expenseId: string }>
}

const PAYMENT_WINDOW_DAYS = 14
const EXPENSE_WINDOW_DAYS = 7
const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000
const same = (a: number, b: number) => Math.abs(a - b) < 0.015
const names = (text: string, invoiceNumber: string) => {
  const digits = Number(invoiceNumber.replace(/\D/g, ''))
  const m = /\bT+H+H?[\s-]*0*(\d+)\b/i.exec(text)
  return Number.isFinite(digits) && !!m && Number(m[1]) === digits
}

const COMMON = new Set(['from', 'with', 'card', 'payment', 'limited', 'london', 'transaction', 'intertabac', 'ticket', 'tickets'])
const words = (text: string) => (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !COMMON.has(w))

/** True when the two texts share a word of four letters or more, even inside a longer word. */
export function sharesWord(a: string, b: string): boolean {
  const wa = words(a)
  const wb = words(b)
  return wa.some((x) => wb.some((y) => x.includes(y) || y.includes(x)))
}

/**
 * Pair statement rows with payments and expenses recorded by hand, so nothing
 * is counted twice. Money in pairs with an unlinked invoice payment of the
 * same amount (in pounds, or in the currency the payer sent) within two weeks.
 * Money out pairs with an unlinked expense of the same amount (within 1% for
 * a payment in another currency) within a week
 * whose description shares a word with the bank line, so two unrelated
 * payments of the same small amount are not confused.
 * Each payment and expense is used once, by the nearest row.
 */
export function planLinks(txs: LinkTx[], payments: LinkPayment[], expenses: LinkExpense[]): LinkPlan {
  const plan: LinkPlan = { payments: [], expenses: [] }
  const usedPayments = new Set<string>()
  const usedExpenses = new Set<string>()
  const ordered = [...txs].sort((a, b) => a.date.localeCompare(b.date))
  for (const tx of ordered) {
    if (tx.direction === 'in') {
      const hits = payments
        .filter(
          (p) =>
            !usedPayments.has(p.id) &&
            dayGap(p.paid_on, tx.date) <= PAYMENT_WINDOW_DAYS &&
            ((p.currency === tx.currency && same(p.amount, tx.amount)) ||
              (tx.bill_amount != null && p.currency === tx.bill_currency && same(p.amount, tx.bill_amount)))
        )
        .sort(
          (a, b) =>
            Number(names(tx.text, b.invoice_number)) - Number(names(tx.text, a.invoice_number)) ||
            dayGap(a.paid_on, tx.date) - dayGap(b.paid_on, tx.date)
        )
      const hit = hits[0]
      if (hit) {
        usedPayments.add(hit.id)
        plan.payments.push({ txKey: tx.key, paymentId: hit.id, invoiceId: hit.invoice_id, invoiceNumber: hit.invoice_number })
      }
    } else {
      // A card payment abroad was often logged at a guessed exchange rate, so
      // allow it to be a little out.
      const slack = tx.bill_amount != null ? Math.max(0.1, tx.amount * 0.01) : 0.015
      const hit = expenses
        .filter(
          (e) =>
            !usedExpenses.has(e.id) &&
            e.currency === tx.currency &&
            Math.abs(e.amount - tx.amount) <= slack &&
            dayGap(e.date, tx.date) <= EXPENSE_WINDOW_DAYS &&
            sharesWord(e.description, tx.text)
        )
        .sort((a, b) => Math.abs(a.amount - tx.amount) - Math.abs(b.amount - tx.amount) || dayGap(a.date, tx.date) - dayGap(b.date, tx.date))[0]
      if (hit) {
        usedExpenses.add(hit.id)
        plan.expenses.push({ txKey: tx.key, expenseId: hit.id })
      }
    }
  }
  return plan
}
