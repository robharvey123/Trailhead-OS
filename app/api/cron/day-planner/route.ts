import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { runPlannerTick } from '@/lib/planner/auto'

export const maxDuration = 60

/**
 * Every 15 minutes: the morning plan and summary at each user's morning time,
 * a replan when a meeting lands, moves or is cancelled, and the wrap-up at the
 * end of the working day. Times are London and per user (Settings > Day planner),
 * which is why this runs often rather than at fixed UTC times.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runPlannerTick()
  return NextResponse.json({ ok: true, users: result.users, ran: result.ran.length, failed: result.failed.length })
}

export const GET = withCronMonitor('day-planner', handler)
