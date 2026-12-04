import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Set the lock date ({ lock_date: 'YYYY-MM-DD' }) or clear it ({ lock_date: null }). */
export async function PATCH(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const date = body.lock_date
  if (date !== null && !(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
    return NextResponse.json({ error: 'Pick a date' }, { status: 400 })
  }
  const { error } = await auth.supabase.from('os_company_settings').update({ lock_date: date }).eq('key', 'default')
  if (error) return NextResponse.json({ error: 'Run the year end migration first' }, { status: 400 })
  return NextResponse.json({ ok: true })
}
