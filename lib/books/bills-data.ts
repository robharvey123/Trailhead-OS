// Reads supplier bills and the bank lines that pay them. Server only; RLS
// limits it to owner/admin.
//
// Both reads tolerate the bills migration not having been run yet: they come
// back empty with ready: false.

import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateTotals, roundMoney, type LineItem } from '@/lib/types'
import { billState, type AgedItem, type Bill, type BillPayment } from './bills'

interface BillRow {
  id: string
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
  paid_personally_on: string | null
  paid_personally_code: string | null
  void: boolean
}

export const BILL_COLUMNS =
  'id, supplier, reference, description, issue_date, due_date, currency, fx_rate_to_gbp, net, vat, ledger_account_code, paid_personally_on, paid_personally_code, void'

export function billFromRow(r: BillRow): Bill {
  return {
    id: r.id,
    supplier: r.supplier,
    reference: r.reference,
    description: r.description,
    issueDate: r.issue_date,
    dueDate: r.due_date,
    currency: r.currency,
    fxRateToGbp: Number(r.fx_rate_to_gbp) || 1,
    net: Number(r.net) || 0,
    vat: Number(r.vat) || 0,
    ledgerCode: r.ledger_account_code,
    paidPersonallyOn: r.paid_personally_on,
    paidPersonallyCode: r.paid_personally_code,
    void: r.void,
  }
}

export async function listBills(supabase: SupabaseClient): Promise<{ ready: boolean; error?: string; bills: Bill[] }> {
  const { data, error } = await supabase.from('bills').select(BILL_COLUMNS).order('due_date').limit(5000)
  if (error) return { ready: false, error: error.message, bills: [] }
  return { ready: true, bills: ((data ?? []) as BillRow[]).map(billFromRow) }
}

/** Bank line id to the bill it pays. Empty before the bills migration. */
export async function listBillLinks(supabase: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await supabase.from('bank_transactions').select('id, bill_id').not('bill_id', 'is', null).limit(5000)
  if (error) return new Map()
  return new Map(((data ?? []) as Array<{ id: string; bill_id: string }>).map((r) => [r.id, r.bill_id]))
}

/** The bank lines that pay bills, with their pound values where the line carries one. */
export async function listBillPayments(supabase: SupabaseClient): Promise<BillPayment[]> {
  const { data, error } = await supabase
    .from('bank_transactions')
    .select('id, bill_id, occurred_at, completed_at, amount, currency, amount_gbp, bill_amount, bill_currency, state')
    .not('bill_id', 'is', null)
    .limit(5000)
  if (error) return []
  type Row = {
    id: string
    bill_id: string
    occurred_at: string
    completed_at: string | null
    amount: number
    currency: string
    amount_gbp: number | null
    bill_amount: number | null
    bill_currency: string | null
    state: string | null
  }
  return ((data ?? []) as Row[])
    .filter((r) => !['declined', 'failed', 'reverted'].includes(r.state ?? ''))
    .map((r) => ({
      billId: r.bill_id,
      lineId: r.id,
      date: (r.completed_at ?? r.occurred_at).slice(0, 10),
      amount: Number(r.amount) || 0,
      currency: r.currency,
      amountGbp:
        r.currency === 'GBP'
          ? Number(r.amount) || 0
          : r.amount_gbp != null
            ? Number(r.amount_gbp)
            : r.bill_currency === 'GBP' && r.bill_amount != null
              ? Number(r.bill_amount)
              : null,
    }))
}

/** Unpaid invoices, for aged debtors and the cash forecast. */
export async function listOpenInvoiceItems(supabase: SupabaseClient): Promise<AgedItem[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('id, invoice_number, issue_date, due_date, status, line_items, vat_rate, currency, fx_rate_to_gbp, bill_to_name')
    .in('status', ['sent', 'overdue', 'part_paid'])
    .is('deleted_at', null)
    .limit(5000)
  if (error) throw new Error(error.message)
  type Row = {
    id: string
    invoice_number: string
    issue_date: string
    due_date: string | null
    line_items: LineItem[] | null
    vat_rate: number | null
    currency: string | null
    fx_rate_to_gbp: number | null
    bill_to_name: string | null
  }
  const rows = (data ?? []) as Row[]
  if (rows.length === 0) return []
  const { data: payData, error: payErr } = await supabase
    .from('invoice_payments')
    .select('invoice_id, amount')
    .in(
      'invoice_id',
      rows.map((r) => r.id)
    )
  if (payErr) throw new Error(payErr.message)
  const paid = new Map<string, number>()
  for (const p of (payData ?? []) as Array<{ invoice_id: string; amount: number }>) {
    paid.set(p.invoice_id, (paid.get(p.invoice_id) ?? 0) + (Number(p.amount) || 0))
  }
  return rows
    .map((r) => {
      const total = calculateTotals(r.line_items ?? [], Number(r.vat_rate) || 0).total
      const outstanding = roundMoney(total - (paid.get(r.id) ?? 0))
      const fx = Number(r.fx_rate_to_gbp) || 1
      return {
        id: r.id,
        party: r.bill_to_name ?? '',
        reference: r.invoice_number,
        dueDate: r.due_date ?? r.issue_date,
        currency: r.currency ?? 'GBP',
        outstanding,
        outstandingGbp: roundMoney(outstanding * fx),
        href: `/invoicing/${r.id}`,
      }
    })
    .filter((i) => i.outstanding > 0.005)
}

/** Null when a bill can be posted to this account, else the reason it cannot. */
export async function checkBillAccount(supabase: SupabaseClient, code: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('ledger_accounts')
    .select('code, type, archived, bank_account_id')
    .eq('code', code)
    .maybeSingle<{ code: string; type: string; archived: boolean; bank_account_id: string | null }>()
  if (error) return 'Run the ledger migration first.'
  if (!data || data.archived) return 'That account does not exist.'
  if (data.bank_account_id) return 'A bill cannot be posted to a bank account.'
  if (data.type !== 'expense' && data.type !== 'asset') return 'Post a bill to a cost or asset account.'
  return null
}

/** Null when a director's loan account is fine for a personal payment. */
export async function checkLoanAccount(supabase: SupabaseClient, code: string): Promise<string | null> {
  const { data } = await supabase.from('ledger_accounts').select('code, subtype, archived').eq('code', code).maybeSingle<{ code: string; subtype: string; archived: boolean }>()
  if (!data || data.archived) return 'That loan account does not exist.'
  if (data.subtype !== 'director') return 'Choose a director’s loan account.'
  return null
}

export interface BillOption {
  id: string
  label: string
  currency: string
  outstanding: number
  dueDate: string
}

/** Bills for the bank feed: open ones to pay, and a label for every bill. */
export async function loadBillOptions(supabase: SupabaseClient, asAt: string): Promise<{ open: BillOption[]; labels: Record<string, string> }> {
  const [{ bills }, payments] = await Promise.all([listBills(supabase), listBillPayments(supabase)])
  const labels: Record<string, string> = {}
  const open: BillOption[] = []
  for (const bill of bills) {
    const label = `${bill.supplier}${bill.reference ? ` ${bill.reference}` : ''}`
    labels[bill.id] = label
    const state = billState(bill, payments, asAt)
    if (state.status === 'void' || state.status === 'paid') continue
    open.push({ id: bill.id, label, currency: bill.currency, outstanding: state.outstanding, dueDate: bill.dueDate })
  }
  return { open, labels }
}
