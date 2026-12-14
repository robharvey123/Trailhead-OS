import { NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { syncStripe } from '@/lib/stripe/sync'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Manual "Sync now" for the Stripe feed. */
export async function POST() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await syncStripe())
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}
