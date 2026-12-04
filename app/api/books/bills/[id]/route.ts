import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseBillInput } from '@/lib/books/bills'
import { checkBillAccount, checkLoanAccount } from '@/lib/books/bills-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/**
 * Change a bill.
 *   { action: 'edit', ...fields }                       same fields as creating one
 *   { action: 'paid_personally', date, loan_code? }     a director paid it: Dr Trade creditors, Cr their loan account
 *   { action: 'unpay' }                                  undo a personal payment
 *   { action: 'void' } | { action: 'unvoid' }
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const supabase = auth.supabase as unknown as SupabaseClient
  const { data: bill } = await supabase
    .from('bills')
    .select('id, issue_date, void, paid_personally_on')
    .eq('id', id)
    .maybeSingle<{ id: string; issue_date: string; void: boolean; paid_personally_on: string | null }>()
  if (!bill) return NextResponse.json({ error: 'Bill not found' }, { status: 404 })
  const { count: bankPayments } = await supabase.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('bill_id', id)

  let patch: Record<string, unknown>
  switch (body.action) {
    case 'edit': {
      const parsed = parseBillInput(body)
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
      const problem = await checkBillAccount(supabase, parsed.bill.ledger_account_code)
      if (problem) return NextResponse.json({ error: problem }, { status: 400 })
      patch = { ...parsed.bill }
      break
    }
    case 'paid_personally': {
      if (bill.void) return NextResponse.json({ error: 'This bill is void' }, { status: 400 })
      if (bankPayments) return NextResponse.json({ error: 'This bill already has a bank payment. Undo that in the bank feed first.' }, { status: 400 })
      if (!isDate(body.date)) return NextResponse.json({ error: 'Enter the date it was paid' }, { status: 400 })
      if (body.date < bill.issue_date) return NextResponse.json({ error: 'It cannot be paid before the bill date' }, { status: 400 })
      const loan = typeof body.loan_code === 'string' && body.loan_code ? body.loan_code : '2500'
      const problem = await checkLoanAccount(supabase, loan)
      if (problem) return NextResponse.json({ error: problem }, { status: 400 })
      patch = { paid_personally_on: body.date, paid_personally_code: loan }
      break
    }
    case 'unpay':
      patch = { paid_personally_on: null, paid_personally_code: null }
      break
    case 'void':
      if (bankPayments || bill.paid_personally_on) {
        return NextResponse.json({ error: 'A paid bill cannot be voided. Undo the payment first.' }, { status: 400 })
      }
      patch = { void: true }
      break
    case 'unvoid':
      patch = { void: false }
      break
    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  }
  const { error } = await supabase.from('bills').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** Delete a bill entered by mistake. Only one with no payment against it. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const supabase = auth.supabase as unknown as SupabaseClient
  const { count } = await supabase.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('bill_id', id)
  if (count) return NextResponse.json({ error: 'This bill has a bank payment. Undo it in the bank feed first, or void the bill.' }, { status: 400 })
  const { error } = await supabase.from('bills').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
