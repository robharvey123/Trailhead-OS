import { NextRequest, NextResponse } from 'next/server'
import { getWebhookSecret, syncRevolut } from '@/lib/revolut/sync'
import { verifyRevolutSignature } from '@/lib/revolut/webhook'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Revolut Business webhook (TransactionCreated, TransactionStateChanged).
 * The payload is only a trigger: after the signature check we re-read the
 * last two days from the API, so replays, out-of-order delivery and partial
 * payloads cannot corrupt the feed.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const secret = await getWebhookSecret()
  if (!secret) {
    return NextResponse.json({ error: 'Revolut webhook is not configured' }, { status: 400 })
  }

  const valid = verifyRevolutSignature({
    rawBody,
    timestamp: request.headers.get('revolut-request-timestamp'),
    signature: request.headers.get('revolut-signature'),
    secret,
  })
  if (!valid) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    const result = await syncRevolut({ days: 2 })
    return NextResponse.json({ received: true, ...result })
  } catch (err) {
    // 500 so Revolut retries; the hourly cron is the backstop.
    console.error('Revolut webhook sync failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 })
  }
}
