import { NextResponse } from 'next/server'
import { syncAllGa4Sites } from '@/lib/growth/ga4'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const maxDuration = 120

// Daily Google Analytics 4 pull for every Growth site with a linked property.
async function handler(request: Request): Promise<Response> {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await syncAllGa4Sites()
    return NextResponse.json(result, { status: result.errors.length > 0 ? 500 : 200 })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'GA4 sync failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('ga4-sync', handler)
