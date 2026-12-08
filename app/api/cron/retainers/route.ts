import { NextResponse } from 'next/server'
import { londonDate } from '@/lib/invoices/schedule'
import { runRetainers } from '@/lib/retainers/billing'
import { matchPayoutsToBank } from '@/lib/retainers/sync'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const runtime = 'nodejs'
export const maxDuration = 120

/**
 * Daily: raise and send retainer invoices that are due, collect Direct Debit
 * invoices, retry failed collections, and match GoCardless payouts to the
 * bank feed.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await runRetainers(londonDate())
    const payoutsMatched = await matchPayoutsToBank().catch(() => 0)
    return NextResponse.json({ ok: true, ...result, payouts_matched: payoutsMatched })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Retainer run failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('retainers', handler)
