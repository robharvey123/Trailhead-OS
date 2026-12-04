import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { importStatement } from '@/lib/bank-import/import'
import { parseStatementCsv } from '@/lib/bank-import/statement'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 5 * 1024 * 1024

/** POST multipart { file, bank }: import a bank's CSV export into the feed. Admin only. */
export async function POST(request: Request) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    const form = await request.formData()
    const file = form.get('file')
    const bank = String(form.get('bank') ?? '').trim().slice(0, 40)
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file to import.' }, { status: 400 })
    if (!bank) return NextResponse.json({ error: 'Say which bank the statement is from.' }, { status: 400 })
    if (/^revolut$/i.test(bank)) {
      return NextResponse.json({ error: 'Revolut is connected live, so it does not need statements.' }, { status: 400 })
    }
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'That file is over 5 MB.' }, { status: 400 })
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      return NextResponse.json(
        { error: 'PDF statements cannot be read here yet. Download the same period as a CSV from your bank and import that.' },
        { status: 415 }
      )
    }
    const statement = parseStatementCsv(await file.text(), bank)
    if (statement.lines.length === 0) {
      return NextResponse.json({ error: 'No transactions found. Check the file has a date column and amounts.' }, { status: 400 })
    }
    const summary = await importStatement(auth.supabase as unknown as SupabaseClient, statement)
    return NextResponse.json({ ok: true, summary })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Import failed' }, { status: 400 })
  }
}
