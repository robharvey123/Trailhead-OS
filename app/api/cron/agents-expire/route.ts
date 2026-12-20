import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { expirePendingActions } from '@/lib/agents/service'
import { agentDb } from '@/lib/agents/http'

export const maxDuration = 60

/** Hourly: pending agent actions past expires_at become expired. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const expired = await expirePendingActions(agentDb)
  return NextResponse.json({ ok: true, expired })
}

export const GET = withCronMonitor('agents-expire', handler)
