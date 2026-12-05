import { NextRequest, NextResponse } from 'next/server'
import { parseEmployee } from '@/lib/books/payroll-input'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Update someone on the payroll: tax code changes, salary, leaving date. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const row = parseEmployee(body)
  if ('error' in row) return NextResponse.json({ error: row.error }, { status: 400 })
  const { error } = await auth.supabase.from('payroll_employees').update(row).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
