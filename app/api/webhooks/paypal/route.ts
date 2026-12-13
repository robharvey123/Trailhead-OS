import { NextRequest, NextResponse } from 'next/server'
import { settlePayPalOrder } from '@/lib/paypal/checkout'
import { paypalConfigured, verifyWebhook } from '@/lib/paypal/client'

export const runtime = 'nodejs'
export const maxDuration = 30

interface PayPalEvent {
  event_type?: string
  resource?: {
    id?: string
    status?: string
    supplementary_data?: { related_ids?: { order_id?: string } }
  }
}

/**
 * PayPal webhook. Subscribed events: CHECKOUT.ORDER.APPROVED,
 * PAYMENT.CAPTURE.COMPLETED, PAYMENT.CAPTURE.PENDING, PAYMENT.CAPTURE.DENIED.
 *
 * The delivery is verified with PayPal, then the order is read back from the
 * API (never the body) and settled: an approved order is captured, a
 * completed capture records the invoice payment. Refunds and reversals reach
 * Books through the transaction feed.
 */
export async function POST(request: NextRequest) {
  if (!paypalConfigured() || !process.env.PAYPAL_WEBHOOK_ID) {
    return NextResponse.json({ error: 'PayPal webhook is not configured' }, { status: 400 })
  }
  let event: PayPalEvent
  try {
    event = JSON.parse(await request.text()) as PayPalEvent
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  try {
    if (!(await verifyWebhook(request.headers, event))) return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  } catch (err) {
    // PayPal could not be asked: 500 so it retries.
    console.error('PayPal webhook verification failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Verification unavailable' }, { status: 500 })
  }

  const type = event.event_type ?? ''
  const orderId =
    type.startsWith('CHECKOUT.ORDER.') ? event.resource?.id : type.startsWith('PAYMENT.CAPTURE.') ? event.resource?.supplementary_data?.related_ids?.order_id : undefined
  // Events for orders we did not create, or with no order, are acknowledged and dropped.
  if (!orderId) return NextResponse.json({ received: true })

  try {
    const result = await settlePayPalOrder(orderId)
    return NextResponse.json({ received: true, result })
  } catch (err) {
    console.error('PayPal webhook failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}
