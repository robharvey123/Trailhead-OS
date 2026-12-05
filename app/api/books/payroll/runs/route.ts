import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { postPayRun, previewPayRun } from '@/lib/books/payroll-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/**
 * Run payroll for the tax month a pay date falls in:
 * { pay_date, overrides?: { [employeeId]: gross }, preview?: true }.
 * With preview the figures come back without saving anything.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const payDate = typeof body.pay_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.pay_date) ? body.pay_date : ''
  if (!payDate) return NextResponse.json({ error: 'Pick the pay date' }, { status: 400 })
  const overrides: Record<string, number> = {}
  if (body.overrides && typeof body.overrides === 'object') {
    for (const [k, v] of Object.entries(body.overrides as Record<string, unknown>)) {
      const n = Number(v)
      if (v !== '' && v != null && Number.isFinite(n) && n >= 0) overrides[k] = n
    }
  }
  const supabase = auth.supabase as unknown as SupabaseClient
  try {
    if (body.preview) {
      const r = await previewPayRun(supabase, payDate, overrides)
      if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 })
      return NextResponse.json({ ok: true, run: r.run })
    }
    const r = await postPayRun(supabase, auth.user.id, payDate, overrides)
    if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 })
    return NextResponse.json({ ok: true, id: r.id }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not run payroll' }, { status: 500 })
  }
}
