import { NextResponse } from 'next/server'
import { syncAllMailboxes } from '@/lib/google/gmail-sync'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const maxDuration = 60

// Every 5 minutes, every connected mailbox (Rob's first). Incremental from the Gmail history cursor; when there is no
// cursor (first run, or it expired after a long outage) it scans from the last
// good sync, or 14 days back, and carries on over as many runs as it needs.
async function handler(request: Request): Promise<Response> {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await syncAllMailboxes({ sinceDays: 14, budgetMs: 45_000 })
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Gmail sync failed' },
      { status: 500 }
    )
  }
}

export const GET = withCronMonitor('gmail-sync', handler)
