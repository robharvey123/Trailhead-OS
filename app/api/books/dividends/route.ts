import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { allocateDividend, distributableReserves, dividendJournalLines } from '@/lib/books/directors'
import { listShareholders } from '@/lib/books/directors-data'
import { insertJournal } from '@/lib/books/journal-write'
import { loadLedger } from '@/lib/books/ledger-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/**
 * Declare a dividend: { declared_on, share_class?, per_share? | total?, note?, override? }.
 * Split by shares held today and posted as a journal to each holder's loan
 * account. Refused when it is more than the distributable reserves, unless
 * override is set.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const supabase = auth.supabase as unknown as SupabaseClient

  const declaredOn = typeof body.declared_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.declared_on) ? body.declared_on : ''
  if (!declaredOn) return NextResponse.json({ error: 'Pick the date of the board meeting' }, { status: 400 })
  const shareClass = typeof body.share_class === 'string' && body.share_class.trim() ? body.share_class.trim() : 'Ordinary'
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null

  try {
    const holders = await listShareholders(supabase)
    const split = allocateDividend(holders, shareClass, { perShare: Number(body.per_share) || undefined, total: Number(body.total) || undefined })
    if ('error' in split) return NextResponse.json({ error: split.error }, { status: 400 })

    const ctx = await loadLedger(supabase)
    if (!ctx.ready) return NextResponse.json({ error: 'Run the ledger migration first' }, { status: 400 })
    const reserves = distributableReserves(ctx.ledger, ctx.accounts, declaredOn, ctx.yearEnd)
    if (split.total > reserves.available && body.override !== true) {
      return NextResponse.json(
        {
          error: `This is more than the £${reserves.available.toFixed(2)} the books show as available to pay out. A dividend paid without the profits to cover it is unlawful. Check the books are up to date first.`,
          available: reserves.available,
        },
        { status: 409 }
      )
    }

    const { data: dividend, error } = await supabase
      .from('dividends')
      .insert({ declared_on: declaredOn, share_class: shareClass, per_share: split.perShare, total: split.total, note, created_by: auth.user.id })
      .select('id, number')
      .single<{ id: string; number: number }>()
    if (error) throw new Error(error.message)

    const { error: allocErr } = await supabase
      .from('dividend_allocations')
      .insert(split.allocations.map((a) => ({ dividend_id: dividend.id, shareholder_id: a.shareholderId, shares: a.shares, amount: a.amount })))
    if (allocErr) {
      await supabase.from('dividends').delete().eq('id', dividend.id)
      throw new Error(allocErr.message)
    }

    const journalId = await insertJournal(supabase, auth.user.id, {
      date: declaredOn,
      kind: 'dividend',
      reference: `DIV-${dividend.number}`,
      description: `Dividend ${dividend.number}, ${split.perShare} per ${shareClass} share`,
      lines: dividendJournalLines(split.allocations, holders),
    }).catch(async (err) => {
      await supabase.from('dividends').delete().eq('id', dividend.id)
      throw err
    })
    await supabase.from('dividends').update({ journal_id: journalId }).eq('id', dividend.id)
    return NextResponse.json({ ok: true, id: dividend.id, total: split.total }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not declare the dividend' }, { status: 500 })
  }
}
