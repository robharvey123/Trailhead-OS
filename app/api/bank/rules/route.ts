import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** DELETE ?id= removes a saved bank rule. Lines it already coded are left as they are. */
export async function DELETE(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Missing rule id' }, { status: 400 })
  const { error } = await auth.supabase.from('bank_rules').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
