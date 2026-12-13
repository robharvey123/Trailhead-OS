import { NextResponse } from 'next/server'
import { syncPayPal } from '@/lib/paypal/sync'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Manual "Sync now" for the PayPal feed. */
export async function POST() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await syncPayPal())
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}
