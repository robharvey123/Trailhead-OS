import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { setStripeClientCheckoutEnabled } from '@/lib/stripe/checkout'

export const runtime = 'nodejs'

/** { enabled } Send clients to Stripe for card payment (live keys only), or keep it to you for testing. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as { enabled?: unknown }
  if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 })
  try {
    await setStripeClientCheckoutEnabled(body.enabled)
    return NextResponse.json({ enabled: body.enabled })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not save' }, { status: 500 })
  }
}
