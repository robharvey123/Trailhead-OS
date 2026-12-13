import { NextResponse } from 'next/server'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { sendBookingReminders } from '@/lib/booking/flow'

export const maxDuration = 60

/** Every 15 minutes: remind people who booked a call, a day and an hour before. */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await sendBookingReminders()
  return NextResponse.json({ ok: true, ...result })
}

export const GET = withCronMonitor('booking-reminders', handler)
