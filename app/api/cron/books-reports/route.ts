import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { londonToday } from '@/lib/books/data'
import { deliverSavedReport } from '@/lib/books/reports/deliver'
import { SAVED_COLUMNS, savedFromRow, type SavedReportRow } from '@/lib/books/reports/saved'
import { nextSendOn } from '@/lib/books/reports/schedule'
import { supabaseService } from '@/lib/supabase/service'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const maxDuration = 120

/**
 * Daily: email every saved report whose schedule is due, as PDF and Excel,
 * then move its next send date on. A failure is kept on the report and it
 * tries again the next day.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = supabaseService as unknown as SupabaseClient
  const today = londonToday()
  const { data, error } = await db.from('saved_reports').select(SAVED_COLUMNS).neq('schedule', 'none').lte('next_send_on', today).limit(50)
  if (error) return NextResponse.json({ ok: true, skipped: 'saved_reports not ready', detail: error.message })

  const results: Array<{ id: string; ok: boolean; error?: string }> = []
  for (const row of (data ?? []) as SavedReportRow[]) {
    const saved = savedFromRow(row)
    if (!saved) continue
    try {
      const sent = await deliverSavedReport(db, saved, today)
      if (sent.ok) {
        await db
          .from('saved_reports')
          .update({ last_sent_at: new Date().toISOString(), last_error: null, next_send_on: nextSendOn(saved.schedule, saved.scheduleDay, today) })
          .eq('id', saved.id)
        results.push({ id: saved.id, ok: true })
      } else {
        await db.from('saved_reports').update({ last_error: sent.error }).eq('id', saved.id)
        results.push({ id: saved.id, ok: false, error: sent.error })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed'
      await db.from('saved_reports').update({ last_error: message }).eq('id', saved.id)
      results.push({ id: saved.id, ok: false, error: message })
    }
  }
  return NextResponse.json({ ok: true, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) })
}

export const GET = withCronMonitor('books-reports', handler)
