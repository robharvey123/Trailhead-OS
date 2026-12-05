// Saved reports: a name, a report and the query it runs with.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isReportKey, type ReportKey } from './types'

export interface SavedReport {
  id: string
  name: string
  reportKey: ReportKey
  params: Record<string, string>
  pinned: boolean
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
  const { data, error } = await supabase.from('saved_reports').select('id, name, report_key, params, pinned').order('sort_order').order('name')
  if (error) return { ready: false, reports: [] }
  const reports = ((data ?? []) as Array<{ id: string; name: string; report_key: string; params: unknown; pinned: boolean }>)
    .filter((r) => isReportKey(r.report_key))
    .map((r) => ({ id: r.id, name: r.name, reportKey: r.report_key as ReportKey, params: cleanParams(r.params), pinned: r.pinned }))
  return { ready: true, reports }
}
