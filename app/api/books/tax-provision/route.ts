import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { insertJournal } from '@/lib/books/journal-write'
import { loadLedger } from '@/lib/books/ledger-data'
import { taxComputation, taxProvisionLines } from '@/lib/books/year-end'
import { lockMessage } from '@/lib/books/year-end-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/**
 * Book the corporation tax estimate for a financial year: Dr 8000, Cr 2220,
 * dated the year end, for the difference from what is already charged.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null
  if (!date) return NextResponse.json({ error: 'Pick the year' }, { status: 400 })
  const supabase = auth.supabase as unknown as SupabaseClient
  const ctx = await loadLedger(supabase)
  if (!ctx.ready) return NextResponse.json({ error: 'Run the ledger migration first' }, { status: 400 })
  const tax = taxComputation({ ledger: ctx.ledger, accounts: ctx.accounts, assets: ctx.fixedAssets, yearEnd: ctx.yearEnd, date })
  const lines = taxProvisionLines(tax.toBook)
  if (lines.length === 0) return NextResponse.json({ error: 'The tax charge is already booked' }, { status: 400 })
  try {
    const id = await insertJournal(supabase, auth.user.id, {
      date: tax.to,
      kind: 'tax',
      reference: `CT ${tax.to}`,
      description: `Corporation tax for the year to ${tax.to}`,
      lines,
    })
    return NextResponse.json({ ok: true, id, amount: tax.toBook }, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not book it'
    return NextResponse.json({ error: message.includes('journals_kind_check') ? 'Run the year end migration first' : lockMessage(message) }, { status: 400 })
  }
}
