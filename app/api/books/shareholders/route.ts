import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { nextLoanCode } from '@/lib/books/directors-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Add a shareholder or director, with their own loan account if asked. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  if (!name) return NextResponse.json({ error: 'Enter a name' }, { status: 400 })
  const shares = Number(body.shares ?? 0)
  if (!Number.isInteger(shares) || shares < 0) return NextResponse.json({ error: 'Shares must be a whole number' }, { status: 400 })
  const shareClass = typeof body.share_class === 'string' && body.share_class.trim() ? body.share_class.trim().slice(0, 40) : 'Ordinary'
  const address = typeof body.address === 'string' && body.address.trim() ? body.address.trim().slice(0, 300) : null
  const isDirector = Boolean(body.is_director)

  const supabase = auth.supabase as unknown as SupabaseClient
  let dlaCode: string | null = null
  if (body.loan_account) {
    dlaCode = await nextLoanCode(supabase)
    if (!dlaCode) return NextResponse.json({ error: 'No loan account codes left' }, { status: 400 })
    const { error } = await supabase
      .from('ledger_accounts')
      .insert({ code: dlaCode, name: `Loan account, ${name}`, type: 'liability', subtype: 'director', system: false, sort_order: Number(dlaCode) })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  const { data, error } = await supabase
    .from('shareholders')
    .insert({ name, address, is_director: isDirector, shares, share_class: shareClass, dla_code: dlaCode })
    .select('id')
    .single<{ id: string }>()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
