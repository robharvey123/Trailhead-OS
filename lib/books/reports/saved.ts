// Saved reports: a name, a report and the query it runs with.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isSchedule, type Schedule } from './schedule'
import { isReportKey, type ReportKey } from './types'

export interface SavedReport {
  id: string
  name: string
  reportKey: ReportKey
  params: Record<string, string>
  pinned: boolean
  schedule: Schedule
  scheduleDay: number
  recipients: string[]
  formats: Array<'pdf' | 'xlsx'>
  nextSendOn: string | null
  lastSentAt: string | null
  lastError: string | null
}

export const SAVED_COLUMNS = 'id, name, report_key, params, pinned, schedule, schedule_day, recipients, formats, next_send_on, last_sent_at, last_error'

export interface SavedReportRow {
  id: string
  name: string
  report_key: string
  params: unknown
  pinned: boolean
  schedule: string | null
  schedule_day: number | null
  recipients: string[] | null
  formats: string[] | null
  next_send_on: string | null
  last_sent_at: string | null
  last_error: string | null
}

export function savedFromRow(r: SavedReportRow): SavedReport | null {
  if (!isReportKey(r.report_key)) return null
  const formats = (r.formats ?? []).filter((f): f is 'pdf' | 'xlsx' => f === 'pdf' || f === 'xlsx')
  return {
    id: r.id,
    name: r.name,
    reportKey: r.report_key,
    params: cleanParams(r.params),
    pinned: r.pinned,
    schedule: isSchedule(r.schedule) ? r.schedule : 'none',
    scheduleDay: Number(r.schedule_day) || 1,
    recipients: r.recipients ?? [],
    formats: formats.length > 0 ? formats : ['pdf', 'xlsx'],
    nextSendOn: r.next_send_on,
    lastSentAt: r.last_sent_at,
    lastError: r.last_error,
  }
}

/** Query parameters a saved report may keep. Anything else is dropped. */
export const SAVED_PARAMS = ['period', 'ref', 'from', 'to', 'compare', 'account', 'party', 'type', 'q', 'client', 'engagement', 'project', 'workstream', 'by', 'rolling'] as const

export function cleanParams(input: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input || typeof input !== 'object') return out
  for (const k of SAVED_PARAMS) {
    const v = (input as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim() && v.length <= 200) out[k] = v.trim()
  }
  return out
}

/** The link that opens a saved report. A rolling report drops its fixed date so it always runs for the current period. */
export function savedHref(r: Pick<SavedReport, 'id' | 'reportKey' | 'params'>): string {
  const params = { ...r.params }
  if (params.rolling === '1') delete params.ref
  const qs = new URLSearchParams({ ...params, saved: r.id })
  return `/books/reports/${r.reportKey}?${qs.toString()}`
}

export async function listSavedReports(supabase: SupabaseClient): Promise<{ ready: boolean; reports: SavedReport[] }> {
  const { data, error } = await supabase.from('saved_reports').select(SAVED_COLUMNS).order('sort_order').order('name')
  if (error) return { ready: false, reports: [] }
  const reports = ((data ?? []) as SavedReportRow[]).map(savedFromRow).filter((r): r is SavedReport => r !== null)
  return { ready: true, reports }
}
