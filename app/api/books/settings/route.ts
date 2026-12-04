import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Financial year end and the date the books start. */
export async function PATCH(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const month = Number(body.year_end_month)
  const day = Number(body.year_end_day)
  if (!Number.isInteger(month) || month < 1 || month > 12) return NextResponse.json({ error: 'Pick a month' }, { status: 400 })
  const maxDay = new Date(Date.UTC(2024, month, 0)).getUTCDate()
  if (!Number.isInteger(day) || day < 1 || day > maxDay) return NextResponse.json({ error: 'Pick a valid day for that month' }, { status: 400 })
  const start = typeof body.books_start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.books_start_date) ? body.books_start_date : null
  const { error } = await auth.supabase
    .from('os_company_settings')
    .update({ year_end_month: month, year_end_day: day, books_start_date: start })
    .eq('key', 'default')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
