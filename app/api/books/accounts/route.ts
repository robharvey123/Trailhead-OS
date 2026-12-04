import { NextRequest, NextResponse } from 'next/server'
import { parseNewAccount } from '@/lib/books/accounts'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Add an account to the chart. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const parsed = parseNewAccount(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { error } = await auth.supabase
    .from('ledger_accounts')
    .insert({ ...parsed.value, system: false, sort_order: Number(parsed.value.code) })
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: `Code ${parsed.value.code} is already used` }, { status: 409 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true }, { status: 201 })
}

/** Rename an account, or archive or restore one. System accounts cannot be archived. */
export async function PATCH(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const code = typeof body.code === 'string' ? body.code : ''
  const { data: account } = await auth.supabase
    .from('ledger_accounts')
    .select('code, system')
    .eq('code', code)
    .maybeSingle<{ code: string; system: boolean }>()
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  if (typeof body.name === 'string') {
    const name = body.name.trim()
    if (!name) return NextResponse.json({ error: 'Give the account a name' }, { status: 400 })
    patch.name = name.slice(0, 120)
  }
  if (typeof body.archived === 'boolean') {
    if (account.system && body.archived) return NextResponse.json({ error: 'This account is used by the books and cannot be archived' }, { status: 400 })
    patch.archived = body.archived
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await auth.supabase.from('ledger_accounts').update(patch).eq('code', code)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
