import { NextResponse } from 'next/server'
import { sendAlertEmail } from '@/lib/monitoring/alert'
import { withCronMonitor } from '@/lib/monitoring/cron'
import { healthEmailLines, runHealthCheck, sendOffsiteExport } from '@/lib/monitoring/health'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Daily health check: Supabase backups, cron heartbeats, row counts of the
 * money tables. Emails Rob when anything is wrong. On Mondays it always
 * emails (so silence means the checker itself stopped) and sends the off-site
 * data export when OFFSITE_EXPORT_EMAIL is set.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const now = new Date()
  const weekly = now.getUTCDay() === 1 || new URL(request.url).searchParams.get('weekly') === '1'
  const report = await runHealthCheck(now)
  let emailed = false
  if (!report.ok || weekly) {
    const critical = report.problems.some((p) => p.level === 'critical')
    const subject = report.ok ? 'Weekly health: all good' : `${critical ? 'CRITICAL: ' : ''}Health check found ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'}`
    emailed = await sendAlertEmail(subject, healthEmailLines(report, weekly))
  }
  const exported = weekly ? await sendOffsiteExport(now) : null
  return NextResponse.json({ ok: true, healthy: report.ok, problems: report.problems.length, emailed, exported })
}

export const GET = withCronMonitor('health', handler)
