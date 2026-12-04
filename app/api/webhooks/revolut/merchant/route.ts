import { NextRequest, NextResponse } from 'next/server'
import { getMerchantWebhookSecret, settleOrder } from '@/lib/revolut/card-links'
import { verifyRevolutSignature } from '@/lib/revolut/webhook'

export const runtime = 'nodejs'
export const maxDuration = 30

/**
 * Revolut Merchant webhook (ORDER_COMPLETED, ORDER_CANCELLED, ORDER_FAILED).
 * After the signature check the order is read back from the API and its state
 * written to the card link; a completed invoice order records a ledger payment.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const secret = await getMerchantWebhookSecret()
  if (!secret) return NextResponse.json({ error: 'Card payment webhook is not configured' }, { status: 400 })

  const valid = verifyRevolutSignature({
    rawBody,
    timestamp: request.headers.get('revolut-request-timestamp'),
    signature: request.headers.get('revolut-signature'),
    secret,
  })
  if (!valid) return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })

  let orderId = ''
  try {
    const payload = JSON.parse(rawBody) as { order_id?: unknown }
    if (typeof payload.order_id === 'string') orderId = payload.order_id
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }
  // An event without an order, or for an order we did not create, is acknowledged and dropped.
  if (!orderId) return NextResponse.json({ received: true })

  try {
    const link = await settleOrder(orderId)
    return NextResponse.json({ received: true, state: link?.state ?? 'unknown_order' })
  } catch (err) {
    // 500 so Revolut retries.
    console.error('Revolut merchant webhook failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}
