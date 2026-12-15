import { NextResponse } from 'next/server'
import { syncAllGscSites } from '@/lib/growth/gsc'
import { withCronMonitor } from '@/lib/monitoring/cron'

// A new site backfills 90 days in 13 chunks, so allow the full window.
export const maxDuration = 300

// Daily Search Console pull for every Growth site with a gsc_property.
async function handler(request: Request): Promise<Response> {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await syncAllGscSites()
    // A site that fails is a failed run: return 500 so the cron monitor records
    // and emails it, rather than a 200 with the error buried in the body.
    return NextResponse.json(result, { status: result.errors.length > 0 ? 500 : 200 })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'GSC sync failed' },
      { status: 500 }
    )
  }
}

export const GET = withCronMonitor('gsc-sync', handler)
