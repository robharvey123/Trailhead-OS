import { NextResponse } from 'next/server'
import { runAutopilot } from '@/lib/growth/autopilot/run'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Every 10 minutes: automatic SEO for every site whose switch is on. See docs/seo-autopilot.md. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runAutopilot()
  // One site failing never stops the others, but it is still reported.
  if (result.errors.length) return NextResponse.json({ ...result, error: result.errors.join('; ') }, { status: 500 })
  return NextResponse.json({ ok: true, ...result })
}

export const GET = withCronMonitor('growth-autopilot', handler)
