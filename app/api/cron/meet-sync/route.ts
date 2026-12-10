import { NextResponse } from 'next/server'
import { syncGoogleMeetMeetings } from '@/lib/meetings/meet-ingest'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { finaliseOpenCallRooms } from '@/lib/calls/rooms'
import { dailyConfigured } from '@/lib/calls/daily'

export const maxDuration = 60

// Every 15 minutes: Google Meet calls into Meetings, then their recording,
// transcript and Gemini notes as Google makes them. Also logs Trailhead
// calls nobody closed from the app.
async function handler(request: Request): Promise<Response> {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await syncGoogleMeetMeetings({ sinceDays: 3 })
    const calls = dailyConfigured() ? await finaliseOpenCallRooms().catch(() => null) : null
    return NextResponse.json({ ...result, calls })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Meet sync failed' },
      { status: 500 }
    )
  }
}

export const GET = withCronMonitor('meet-sync', handler)
