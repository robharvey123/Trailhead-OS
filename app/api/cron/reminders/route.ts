import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { sendDueReminders } from '@/lib/reminders/notify'

export const maxDuration = 60

/** Every 5 minutes: send browser, bell and email notices for follow-up reminders that are due. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await sendDueReminders()
  return NextResponse.json({ ok: true, ...result })
}

export const GET = withCronMonitor('reminders', handler)
