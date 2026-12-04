import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { nextLoanCode } from '@/lib/books/directors-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Change shares held, address or director flag; give a loan account; archive. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const supabase = auth.supabase as unknown as SupabaseClient
  const { data: holder } = await supabase.from('shareholders').select('id, name, dla_code').eq('id', id).maybeSingle<{ id: string; name: string; dla_code: string | null }>()
  if (!holder) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  if (body.shares !== undefined) {
    const shares = Number(body.shares)
    if (!Number.isInteger(shares) || shares < 0) return NextResponse.json({ error: 'Shares must be a whole number' }, { status: 400 })
    patch.shares = shares
  }
  if (typeof body.address === 'string') patch.address = body.address.trim().slice(0, 300) || null
  if (typeof body.is_director === 'boolean') patch.is_director = body.is_director
  if (typeof body.archived === 'boolean') patch.archived = body.archived
  if (body.loan_account === true && !holder.dla_code) {
    const code = await nextLoanCode(supabase)
    if (!code) return NextResponse.json({ error: 'No loan account codes left' }, { status: 400 })
    const { error } = await supabase
      .from('ledger_accounts')
      .insert({ code, name: `Loan account, ${holder.name}`, type: 'liability', subtype: 'director', system: false, sort_order: Number(code) })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    patch.dla_code = code
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await supabase.from('shareholders').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
