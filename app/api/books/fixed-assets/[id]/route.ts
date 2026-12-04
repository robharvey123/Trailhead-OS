import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { lockMessage } from '@/lib/books/year-end-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** { disposed_on: 'YYYY-MM-DD' } to dispose of an asset, or { disposed_on: null } to undo it. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const date = body.disposed_on
  if (date !== null && !(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
    return NextResponse.json({ error: 'Enter the date it was sold or scrapped' }, { status: 400 })
  }
  const supabase = auth.supabase as unknown as SupabaseClient
  const { data: asset } = await supabase.from('fixed_assets').select('purchase_date').eq('id', id).maybeSingle<{ purchase_date: string }>()
  if (!asset) return NextResponse.json({ error: 'Asset not found' }, { status: 404 })
  if (typeof date === 'string' && date < asset.purchase_date) return NextResponse.json({ error: 'It cannot go before it was bought' }, { status: 400 })
  const { error } = await supabase.from('fixed_assets').update({ disposed_on: date }).eq('id', id)
  if (error) return NextResponse.json({ error: lockMessage(error.message) }, { status: 400 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { error } = await (auth.supabase as unknown as SupabaseClient).from('fixed_assets').delete().eq('id', id)
  if (error) return NextResponse.json({ error: lockMessage(error.message) }, { status: 400 })
  return NextResponse.json({ ok: true })
}
