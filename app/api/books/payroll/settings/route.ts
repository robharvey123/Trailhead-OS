import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** PAYE references and whether the company claims Employment Allowance. */
export async function PATCH(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase().slice(0, 20) : null)
  const paye = clean(body.paye_reference)
  if (paye && !/^\d{3}\/[A-Z0-9]{1,10}$/.test(paye)) return NextResponse.json({ error: 'Employer PAYE reference looks like 123/AB45678' }, { status: 400 })
  const office = clean(body.accounts_office_reference)
  if (office && !/^\d{3}P[A-Z]\d{7}[0-9X]?$/.test(office)) return NextResponse.json({ error: 'Accounts Office reference looks like 123PA00012345' }, { status: 400 })
  const { error } = await auth.supabase
    .from('os_company_settings')
    .update({ paye_reference: paye, accounts_office_reference: office, employment_allowance: Boolean(body.employment_allowance) })
    .eq('key', 'default')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
