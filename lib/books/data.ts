// Loads invoices and expenses and normalises them for the books.
//
// The VAT columns come from a later migration, so they are read in a second
// query that is allowed to fail: the books still work before it has been run.

import { calculateTotals, roundMoney, type LineItem } from '@/lib/types'
import type { createClient } from '@/lib/supabase/server'
import { inferSaleVatCode, isVatCode, vatFromGross, type PurchaseLine, type SaleLine, type VatCode } from './books'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export interface SaleRecord extends SaleLine {
  id: string
  number: string
  customer: string
  country: string | null
  status: string
  currency: string
  net: number
  vat: number
  vatRate: number
  fxRateToGbp: number
  /** True when the VAT treatment was worked out, not set on the invoice. */
  codeInferred: boolean
  workstreamId: string | null
}

export interface PurchaseRecord extends PurchaseLine {
  id: string
  description: string
  currency: string
  gross: number
  taxDeductible: boolean
  hasReceipt: boolean
}

export interface BooksData {
  sales: SaleRecord[]
  purchases: PurchaseRecord[]
  /** Expenses in another currency, left out because they carry no exchange rate. */
  unconverted: Array<{ id: string; date: string; description: string; currency: string; amount: number }>
  /** False until the VAT codes migration has been run. */
  vatColumnsReady: boolean
}

/** Invoices that count as sales: issued, whether or not they are paid yet. */
const COUNTED = ['sent', 'part_paid', 'paid', 'overdue']

export const CATEGORY_LABELS: Record<string, string> = {
  travel: 'Travel',
  software: 'Software',
  equipment: 'Equipment',
  meals: 'Meals',
  subscriptions: 'Subscriptions',
  other: 'Other',
}

interface InvoiceRow {
  id: string
  invoice_number: string
  issue_date: string
  status: string
  line_items: LineItem[] | null
  vat_rate: number | null
  currency: string | null
  fx_rate_to_gbp: number | null
  bill_to_name: string | null
  bill_to_country: string | null
  workstream_id: string | null
  workstreams: { label: string } | { label: string }[] | null
}

interface ExpenseRow {
  id: string
  date: string
  description: string
  amount: number
  currency: string | null
  category: string
  tax_deductible: boolean | null
  receipt_url: string | null
}

export async function loadBooks(supabase: SupabaseClient): Promise<BooksData> {
  const [invoiceRes, expenseRes, invoiceVat, expenseVat] = await Promise.all([
    supabase
      .from('invoices')
      .select('id, invoice_number, issue_date, status, line_items, vat_rate, currency, fx_rate_to_gbp, bill_to_name, bill_to_country, workstream_id, workstreams(label)')
      .in('status', COUNTED)
      .is('deleted_at', null)
      .order('issue_date', { ascending: true })
      .limit(5000),
    supabase
      .from('expenses')
      .select('id, date, description, amount, currency, category, tax_deductible, receipt_url')
      .order('date', { ascending: true })
      .limit(10000),
    supabase.from('invoices').select('id, vat_code').not('vat_code', 'is', null).limit(5000),
    supabase.from('expenses').select('id, vat_code, vat_amount').not('vat_code', 'is', null).limit(10000),
  ])
  if (invoiceRes.error) throw new Error(invoiceRes.error.message)
  if (expenseRes.error) throw new Error(expenseRes.error.message)

  const invoiceCodes = new Map<string, VatCode>()
  for (const row of (invoiceVat.data ?? []) as Array<{ id: string; vat_code: string | null }>) {
    if (isVatCode(row.vat_code)) invoiceCodes.set(row.id, row.vat_code)
  }
  const expenseCodes = new Map<string, { code: VatCode; vat: number | null }>()
  for (const row of (expenseVat.data ?? []) as Array<{ id: string; vat_code: string | null; vat_amount: number | null }>) {
    if (isVatCode(row.vat_code)) expenseCodes.set(row.id, { code: row.vat_code, vat: row.vat_amount == null ? null : Number(row.vat_amount) })
  }

  const sales: SaleRecord[] = ((invoiceRes.data ?? []) as unknown as InvoiceRow[]).map((row) => {
    const vatRate = Number(row.vat_rate) || 0
    const totals = calculateTotals(row.line_items ?? [], vatRate)
    const fx = Number(row.fx_rate_to_gbp) || 1
    const workstream = Array.isArray(row.workstreams) ? row.workstreams[0] : row.workstreams
    const set = invoiceCodes.get(row.id)
    return {
      id: row.id,
      number: row.invoice_number,
      date: row.issue_date,
      customer: row.bill_to_name ?? '',
      country: row.bill_to_country,
      status: row.status,
      currency: row.currency ?? 'GBP',
      net: totals.subtotal,
      vat: totals.vat_amount,
      vatRate,
      fxRateToGbp: fx,
      netGbp: roundMoney(totals.subtotal * fx),
      vatGbp: roundMoney(totals.vat_amount * fx),
      code: set ?? inferSaleVatCode(vatRate, row.bill_to_country),
      codeInferred: !set,
      workstreamId: row.workstream_id,
      group: workstream?.label ?? 'Unassigned',
    }
  })

  const purchases: PurchaseRecord[] = []
  const unconverted: BooksData['unconverted'] = []
  for (const row of (expenseRes.data ?? []) as ExpenseRow[]) {
    const currency = row.currency ?? 'GBP'
    const gross = Number(row.amount) || 0
    if (currency !== 'GBP') {
      unconverted.push({ id: row.id, date: row.date, description: row.description, currency, amount: gross })
      continue
    }
    const vat = expenseCodes.get(row.id)
    const code = vat?.code ?? null
    purchases.push({
      id: row.id,
      date: row.date,
      description: row.description,
      currency,
      gross,
      grossGbp: gross,
      vatGbp: code === 'reverse_charge' ? 0 : vat?.vat ?? vatFromGross(gross, code),
      code,
      category: CATEGORY_LABELS[row.category] ?? row.category,
      taxDeductible: row.tax_deductible ?? true,
      hasReceipt: !!row.receipt_url,
    })
  }

  return { sales, purchases, unconverted, vatColumnsReady: !invoiceVat.error && !expenseVat.error }
}

/** Today in London as YYYY-MM-DD. */
export function londonToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
}
