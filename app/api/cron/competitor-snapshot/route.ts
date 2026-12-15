import { NextResponse } from 'next/server'
import { runWeeklySnapshots } from '@/lib/growth/research-run'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const maxDuration = 300

// Monday 06:30 UTC: competitor snapshot for every site that tracks competitors
// and has not been checked in the last 6 days. Sites with no competitors cost
// nothing. Respects each site's monthly research budget.
async function handler(request: Request): Promise<Response> {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    return NextResponse.json(await runWeeklySnapshots())
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Competitor snapshot run failed' },
      { status: 500 }
    )
  }
}

export const GET = withCronMonitor('competitor-snapshot', handler)
