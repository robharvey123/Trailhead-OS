import { NextRequest, NextResponse } from 'next/server'
import { parseEmployee } from '@/lib/books/payroll-input'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Add someone to the payroll. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const row = parseEmployee(body)
  if ('error' in row) return NextResponse.json({ error: row.error }, { status: 400 })
  const { data, error } = await auth.supabase.from('payroll_employees').insert(row).select('id').single<{ id: string }>()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
