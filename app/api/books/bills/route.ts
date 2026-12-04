import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseBillInput } from '@/lib/books/bills'
import { checkBillAccount, listBills } from '@/lib/books/bills-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

export async function GET() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const result = await listBills(auth.supabase as unknown as SupabaseClient)
  if (!result.ready) return NextResponse.json({ error: result.error ?? 'Run the bills migration first' }, { status: 500 })
  return NextResponse.json({ bills: result.bills })
}

/** Enter a supplier bill. It posts to the ledger on its date, owed to Trade creditors until paid. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const parsed = parseBillInput(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const supabase = auth.supabase as unknown as SupabaseClient
  const problem = await checkBillAccount(supabase, parsed.bill.ledger_account_code)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  const { data, error } = await supabase
    .from('bills')
    .insert({ ...parsed.bill, created_by: auth.user.id })
    .select('id')
    .single<{ id: string }>()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
