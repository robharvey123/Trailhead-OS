import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Delete a manual journal and its lines. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { data: journal } = await auth.supabase.from('journals').select('kind').eq('id', id).maybeSingle<{ kind: string }>()
  if (journal?.kind === 'dividend') {
    return NextResponse.json({ error: 'Delete the dividend on the Directors page instead.' }, { status: 400 })
  }
  const { error } = await auth.supabase.from('journals').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
