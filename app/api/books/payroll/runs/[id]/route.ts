import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { listPayRuns } from '@/lib/books/payroll-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Mark the FPS as filed in Basic PAYE Tools: { fps_filed_on: 'YYYY-MM-DD' | null }. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const filed = typeof body.fps_filed_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fps_filed_on) ? body.fps_filed_on : null
  const { error } = await auth.supabase.from('pay_runs').update({ fps_filed_on: filed }).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** Delete the latest pay run of a tax year and its journal, to run it again. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const supabase = auth.supabase as unknown as SupabaseClient
  const runs = await listPayRuns(supabase)
  const run = runs.find((r) => r.id === id)
  if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (runs.some((r) => r.taxYear === run.taxYear && r.period > run.period)) {
    return NextResponse.json({ error: 'Delete the later pay runs first: each month builds on the ones before it' }, { status: 400 })
  }
  if (run.fpsFiledOn) return NextResponse.json({ error: 'The FPS for this run is marked filed. Unmark it first, and correct HMRC with the next FPS.' }, { status: 400 })
  if (run.journalId) {
    const { error } = await supabase.from('journals').delete().eq('id', run.journalId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  }
  const { error } = await supabase.from('pay_runs').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
