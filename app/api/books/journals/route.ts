import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseJournal } from '@/lib/books/journals'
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

  const { data: journal, error } = await auth.supabase
    .from('journals')
    .insert({ date: j.date, kind: j.kind, reference: j.reference, description: j.description, created_by: auth.user.id })
    .select('id')
    .single<{ id: string }>()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const { error: linesErr } = await auth.supabase.from('journal_lines').insert(
    j.lines.map((l, i) => ({
      journal_id: journal.id,
      account_code: l.accountCode,
      debit: l.debit,
      credit: l.credit,
      description: l.description,
      sort_order: i,
    }))
  )
  if (linesErr) {
    await auth.supabase.from('journals').delete().eq('id', journal.id)
    return NextResponse.json({ error: linesErr.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true, id: journal.id }, { status: 201 })
}
