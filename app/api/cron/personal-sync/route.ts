import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { syncPersonal } from '@/lib/personal/sync'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const maxDuration = 120

/**
 * Personal balances and bank transactions, three times a day. Banks allow
 * about four unattended reads a day, which leaves one for the Sync button.
 * A failed source is recorded on its connection; the run itself only fails
 * if the database is unreachable.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const s = await syncPersonal(createAdminClient())
    // Counts only: no balances or names in the cron log.
    return NextResponse.json({ ok: true, connections: s.connections, synced: s.ok, failed: s.failed, newTransactions: s.newTransactions, flagged: s.flagged })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('personal-sync', handler)
