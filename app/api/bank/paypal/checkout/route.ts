import { NextRequest, NextResponse } from 'next/server'
import { setPayPalCheckoutEnabled } from '@/lib/paypal/checkout'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** { enabled } Offer "Pay with PayPal or card" on client invoices, or not. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as { enabled?: unknown }
  if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 })
  try {
    await setPayPalCheckoutEnabled(body.enabled)
    return NextResponse.json({ enabled: body.enabled })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not save' }, { status: 500 })
  }
}
