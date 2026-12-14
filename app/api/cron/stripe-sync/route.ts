import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { stripeConfigured } from '@/lib/stripe/checkout'
import { syncStripe } from '@/lib/stripe/sync'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Hourly: the Stripe balance and its transactions into the bank feed, plus any checkout the webhook missed. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!stripeConfigured()) return NextResponse.json({ ok: true, skipped: 'Stripe is not configured' })
  try {
    return NextResponse.json({ ok: true, ...(await syncStripe()) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('stripe-sync', handler)
