import { vatCodeFromRate, vatFromGross } from '@/lib/books/books'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { recordBankPayment } from '@/lib/revolut/sync'
import { unmatchBankLine } from '@/lib/bank/release'
import { checkExplainAccount } from '@/lib/books/explain'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkExpenseAccount } from '@/lib/books/expense-accounts-db'

export const runtime = 'nodejs'


type TxRow = {
  id: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  reference: string | null
  description: string | null
  merchant_name: string | null
  occurred_at: string
  completed_at: string | null
  review_status: string
  internal: boolean
  suggested_category: string | null
  suggested_account_code: string | null
}

/**
 * Review one bank transaction.
 *   { action: 'expense', category?, description?, billable?, account_id?, engagement_id? }
 *   { action: 'match', invoice_id }
 *   { action: 'explain', ledger_account_code }  posts the line straight to a ledger account
 *   { action: 'bill', bill_id }                 pays a supplier bill: explained to Trade creditors
 *   { action: 'ignore' } | { action: 'reopen' }
 *   { action: 'unmatch' }                       undoes an invoice match: deletes the payment it recorded
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''

  const { data: tx, error } = await auth.supabase
    .from('bank_transactions')
    .select('id, direction, amount, currency, reference, description, merchant_name, occurred_at, completed_at, review_status, internal, suggested_category, suggested_account_code')
    .eq('id', id)
    .maybeSingle<TxRow>()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!tx) return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })

  const now = new Date().toISOString()

  try {
    if (action === 'ignore') {
      if (tx.review_status !== 'new') {
        return NextResponse.json({ error: 'Only unreviewed transactions can be dismissed' }, { status: 400 })
      }
      const { error: upErr } = await auth.supabase
        .from('bank_transactions')
        .update({ review_status: 'ignored', reviewed_at: now })
        .eq('id', id)
      if (upErr) throw new Error(upErr.message)
      return NextResponse.json({ ok: true })
    }

    if (action === 'unmatch') {
      if (tx.review_status !== 'matched') {
        return NextResponse.json({ error: 'Only matched transactions can be unmatched' }, { status: 400 })
      }
      const result = await unmatchBankLine(tx.id, createAdminClient() as unknown as SupabaseClient)
      return NextResponse.json({ ok: true, ...result })
    }

    if (action === 'reopen') {
      if (tx.review_status !== 'ignored' && tx.review_status !== 'explained') {
        return NextResponse.json({ error: 'Only dismissed or explained transactions can be reopened' }, { status: 400 })
      }
      const { error: upErr } = await auth.supabase
        .from('bank_transactions')
        .update(tx.review_status === 'explained' ? { review_status: 'new', reviewed_at: null, ledger_account_code: null } : { review_status: 'new', reviewed_at: null })
        .eq('id', id)
      if (upErr) throw new Error(upErr.message)
      // A bill payment comes off the bill too. Allowed to fail before the
      // bills migration, when there is no bill_id to clear.
      if (tx.review_status === 'explained') {
        await auth.supabase.from('bank_transactions').update({ bill_id: null }).eq('id', id)
      }
      return NextResponse.json({ ok: true })
    }

    if (tx.review_status !== 'new') {
      return NextResponse.json({ error: 'This transaction has already been reviewed' }, { status: 400 })
    }

    if (action === 'explain') {
      const code = typeof body.ledger_account_code === 'string' ? body.ledger_account_code : null
      const problem = await checkExplainAccount(auth.supabase as unknown as SupabaseClient, code)
      if (problem) return NextResponse.json({ error: problem }, { status: 400 })
      const { error: upErr } = await auth.supabase
        .from('bank_transactions')
        .update({ review_status: 'explained', ledger_account_code: code, reviewed_at: now })
        .eq('id', id)
        .eq('review_status', 'new')
      if (upErr) throw new Error(upErr.message)
      return NextResponse.json({ ok: true })
    }

    if (action === 'bill') {
      if (tx.direction !== 'out') {
        return NextResponse.json({ error: 'Only money out can pay a bill' }, { status: 400 })
      }
      const billId = typeof body.bill_id === 'string' ? body.bill_id : ''
      const { data: bill, error: billErr } = await auth.supabase
        .from('bills')
        .select('id, void, paid_personally_on')
        .eq('id', billId)
        .maybeSingle<{ id: string; void: boolean; paid_personally_on: string | null }>()
      if (billErr) return NextResponse.json({ error: 'Run the bills migration first' }, { status: 400 })
      if (!bill) return NextResponse.json({ error: 'Bill not found' }, { status: 404 })
      if (bill.void) return NextResponse.json({ error: 'That bill is void' }, { status: 400 })
      if (bill.paid_personally_on) return NextResponse.json({ error: 'That bill is marked as paid personally' }, { status: 400 })
      const { error: upErr } = await auth.supabase
        .from('bank_transactions')
        .update({ review_status: 'explained', ledger_account_code: '2100', bill_id: bill.id, reviewed_at: now })
        .eq('id', id)
        .eq('review_status', 'new')
      if (upErr) throw new Error(upErr.message)
      return NextResponse.json({ ok: true })
    }

    if (action === 'expense') {
      if (tx.direction !== 'out') {
        return NextResponse.json({ error: 'Only money out can become an expense' }, { status: 400 })
      }
      // The account picked, an old category name, or the line's suggestion.
      const check = await checkExpenseAccount(
        auth.supabase as unknown as SupabaseClient,
        body.ledger_account_code ?? body.category ?? tx.suggested_account_code ?? tx.suggested_category ?? '6900'
      )
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })
      const description =
        (typeof body.description === 'string' && body.description.trim()) ||
        tx.merchant_name ||
        tx.description ||
        tx.reference ||
        'Revolut payment'

      const { data: expense, error: insErr } = await auth.supabase
        .from('expenses')
        .insert({
          date: (tx.completed_at ?? tx.occurred_at).slice(0, 10),
          description,
          amount: Number(tx.amount),
          currency: tx.currency,
          ledger_account_code: check.code,
          account_id: typeof body.account_id === 'string' && body.account_id ? body.account_id : null,
          engagement_id: typeof body.engagement_id === 'string' && body.engagement_id ? body.engagement_id : null,
          billable: Boolean(body.billable),
          billed: false,
          tax_deductible: true,
          source: 'bank',
          bank_transaction_id: tx.id,
          user_id: auth.user.id,
        })
        .select('id')
        .single<{ id: string }>()
      if (insErr) {
        if (insErr.code === '23505') return NextResponse.json({ error: 'This transaction is already an expense' }, { status: 409 })
        throw new Error(insErr.message)
      }
      // A receipt already pulled from Revolut goes onto the expense. Read apart
      // from the main select so this works before the receipts migration is run.
      const { data: receipt } = await auth.supabase
        .from('bank_transactions')
        .select('receipt_path, tax_rate_percent')
        .eq('id', id)
        .maybeSingle<{ receipt_path: string | null; tax_rate_percent: number | null }>()
      if (receipt?.receipt_path) {
        await auth.supabase.from('expenses').update({ receipt_url: receipt.receipt_path }).eq('id', expense.id)
      }
      // The VAT rate entered in the Revolut app becomes the expense's VAT code.
      // Its own update, and allowed to fail, so this works before the VAT
      // codes migration is run.
      const vatCode = tx.currency === 'GBP' ? vatCodeFromRate(receipt?.tax_rate_percent == null ? null : Number(receipt.tax_rate_percent)) : null
      if (vatCode) {
        await auth.supabase
          .from('expenses')
          .update({ vat_code: vatCode, vat_amount: vatFromGross(Number(tx.amount), vatCode) })
          .eq('id', expense.id)
      }
      const { error: upErr } = await auth.supabase
        .from('bank_transactions')
        .update({ review_status: 'expensed', expense_id: expense.id, reviewed_at: now })
        .eq('id', id)
      if (upErr) throw new Error(upErr.message)
      return NextResponse.json({ ok: true, expense_id: expense.id })
    }

    if (action === 'match') {
      if (tx.direction !== 'in') {
        return NextResponse.json({ error: 'Only money in can be matched to an invoice' }, { status: 400 })
      }
      const invoiceId = typeof body.invoice_id === 'string' ? body.invoice_id : ''
      const { data: invoice } = await auth.supabase
        .from('invoices')
        .select('id, invoice_number, currency, status')
        .eq('id', invoiceId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string; invoice_number: string; currency: string | null; status: string }>()
      if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
      if ((invoice.currency ?? 'GBP') !== tx.currency) {
        return NextResponse.json(
          { error: `This payment is ${tx.currency} and the invoice is ${invoice.currency ?? 'GBP'}. Record the payment on the invoice by hand, then dismiss this line.` },
          { status: 400 }
        )
      }
      if (invoice.status === 'draft' || invoice.status === 'cancelled') {
        return NextResponse.json({ error: `Invoice ${invoice.invoice_number} is ${invoice.status}` }, { status: 400 })
      }
      // The ledger write runs with the service role, like the Stripe webhook.
      await recordBankPayment(createAdminClient(), { ...tx, amount: Number(tx.amount) }, invoice, 'Matched from the Revolut bank feed.')
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to update transaction' }, { status: 500 })
  }
}
