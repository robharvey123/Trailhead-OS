import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { paypalConfigured } from '@/lib/paypal/client'
import { syncPayPal } from '@/lib/paypal/sync'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Hourly: PayPal balances and transactions into the bank feed, plus any checkout the webhook missed. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!paypalConfigured()) return NextResponse.json({ ok: true, skipped: 'PayPal is not configured' })
  try {
    return NextResponse.json({ ok: true, ...(await syncPayPal()) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('paypal-sync', handler)
