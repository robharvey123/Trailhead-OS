import { NextResponse } from 'next/server'
import { sendReminderEmail } from '@/lib/rfi/automation'
import { currentLinkUrl, logRfiEvent, publicRequestShape } from '@/lib/rfi/server'
import { supabaseService } from '@/lib/supabase/service'
import type { RfiRequestRow } from '@/lib/rfi/types'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const maxDuration = 60

const MAX_REMINDERS = 3

/**
 * Daily: a short reminder to the recipient of each request that has reminders
 * on, is sent or in progress, has had no client activity for N days (N per
 * request, counted from the last activity, the last reminder or the send), and
 * has had fewer than 3 reminders. Needs a link the OS can rebuild (see
 * token_ciphertext); without one the request is skipped and reported.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabaseService
    .from('rfi_requests')
    .select('*')
    .eq('reminders_enabled', true)
    .in('status', ['sent', 'in_progress'])
    .lt('reminders_sent', MAX_REMINDERS)
    .is('revoked_at', null)
    .is('archived_at', null)
    .not('recipient_email', 'is', null)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const now = Date.now()
  const sent: string[] = []
  const skipped: Array<{ id: string; reason: string }> = []
  for (const row of (data ?? []) as RfiRequestRow[]) {
    const quietSince = Math.max(
      ...[row.last_activity_at, row.last_reminder_at, row.created_at].filter(Boolean).map((v) => new Date(v as string).getTime())
    )
    if (now - quietSince < row.reminder_after_days * 24 * 60 * 60 * 1000) continue
    const url = currentLinkUrl(row)
    if (!url) {
      skipped.push({ id: row.id, reason: 'link cannot be rebuilt or has expired' })
      continue
    }
    const result = await sendReminderEmail(publicRequestShape(row), url, row.recipient_email as string)
    if (!result.sent) {
      skipped.push({ id: row.id, reason: result.reason ?? 'send failed' })
      continue
    }
    await supabaseService
      .from('rfi_requests')
      .update({ reminders_sent: row.reminders_sent + 1, last_reminder_at: new Date().toISOString() })
      .eq('id', row.id)
    await logRfiEvent(row.id, 'reminder_sent', { number: row.reminders_sent + 1 })
    sent.push(row.id)
  }
  return NextResponse.json({ ok: true, sent: sent.length, skipped })
}

export const GET = withCronMonitor('rfi-reminders', handler)
