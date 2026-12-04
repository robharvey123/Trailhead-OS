import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { lockMessage } from '@/lib/books/year-end-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { error } = await (auth.supabase as unknown as SupabaseClient).from('period_adjustments').delete().eq('id', id)
  if (error) return NextResponse.json({ error: lockMessage(error.message) }, { status: 400 })
  return NextResponse.json({ ok: true })
}
