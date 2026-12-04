import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseAdjustmentInput } from '@/lib/books/year-end'
import { lockMessage } from '@/lib/books/year-end-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Add an accrual, prepayment, deferred or accrued income at a period end. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const supabase = auth.supabase as unknown as SupabaseClient
  const { data: accounts, error: accErr } = await supabase.from('ledger_accounts').select('code, type, archived')
  if (accErr) return NextResponse.json({ error: accErr.message }, { status: 500 })
  const parsed = parseAdjustmentInput(body, (accounts ?? []) as Array<{ code: string; type: string; archived: boolean }>)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { data, error } = await supabase
    .from('period_adjustments')
    .insert({ ...parsed.value, created_by: auth.user.id })
    .select('id')
    .single<{ id: string }>()
  if (error) return NextResponse.json({ error: lockMessage(error.message) }, { status: 400 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
