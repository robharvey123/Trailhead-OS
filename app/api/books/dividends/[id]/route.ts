import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Delete a dividend entered in error, with its journal. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { data } = await auth.supabase.from('dividends').select('journal_id').eq('id', id).maybeSingle<{ journal_id: string | null }>()
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await auth.supabase.from('dividends').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (data.journal_id) await auth.supabase.from('journals').delete().eq('id', data.journal_id)
  return NextResponse.json({ ok: true })
}
