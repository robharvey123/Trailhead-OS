import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { salaryJournalLines } from '@/lib/books/directors'
import { listShareholders } from '@/lib/books/directors-data'
import { insertJournal } from '@/lib/books/journal-write'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Record a director's salary for a pay period: { shareholder_id, date, gross, deductions?, employer_ni? }. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const supabase = auth.supabase as unknown as SupabaseClient
  const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : ''
  if (!date) return NextResponse.json({ error: 'Pick the pay date' }, { status: 400 })
  try {
    const holder = (await listShareholders(supabase)).find((h) => h.id === body.shareholder_id)
    if (!holder) return NextResponse.json({ error: 'Pick who is paid' }, { status: 400 })
    const lines = salaryJournalLines({ gross: Number(body.gross), deductions: Number(body.deductions) || 0, employerNi: Number(body.employer_ni) || 0 }, holder)
    if ('error' in lines) return NextResponse.json({ error: lines.error }, { status: 400 })
    const id = await insertJournal(supabase, auth.user.id, {
      date,
      kind: 'salary',
      reference: null,
      description: `Salary, ${holder.name}`,
      lines,
    })
    return NextResponse.json({ ok: true, id }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not record the salary' }, { status: 500 })
  }
}
