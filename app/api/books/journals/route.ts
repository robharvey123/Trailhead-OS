import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseJournal } from '@/lib/books/journals'
import { insertJournal } from '@/lib/books/journal-write'
import { listLedgerAccounts } from '@/lib/books/ledger-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Post a manual journal. Rejected unless debits equal credits. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const accounts = await listLedgerAccounts(auth.supabase as unknown as SupabaseClient).catch(() => [])
  if (accounts.length === 0) return NextResponse.json({ error: 'Run the ledger migration first' }, { status: 400 })
  const parsed = parseJournal(body, accounts)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const j = parsed.value

  if (j.kind === 'opening') {
    const { count } = await auth.supabase.from('journals').select('id', { count: 'exact', head: true }).eq('kind', 'opening')
    if ((count ?? 0) > 0) return NextResponse.json({ error: 'There are opening balances already. Delete them first to enter new ones.' }, { status: 409 })
  }

  try {
    const id = await insertJournal(auth.supabase as unknown as SupabaseClient, auth.user.id, j)
    return NextResponse.json({ ok: true, id }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not save the journal' }, { status: 500 })
  }
}
