import { NextResponse } from 'next/server'
import { revolutConfigured } from '@/lib/revolut/client'
import { syncRevolut } from '@/lib/revolut/sync'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const runtime = 'nodejs'
export const maxDuration = 60

/** Hourly backstop for the Revolut webhook: balances, transactions, invoice matching. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!revolutConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'Revolut is not configured' })
  }
  try {
    return NextResponse.json({ ok: true, ...(await syncRevolut()) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('revolut-sync', handler)
