import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/auth/roles'
import { gatherReportData, londonWeekRange, londonMonthRange, type ReportData } from './data'
import { buildEngagementPeriodReport, type EngagementPeriodSpine } from './period-spine'
import { currentBillingPeriod, londonTodayIso, previousBillingPeriod, type BillingPeriodBasis } from '@/lib/engagements/periods'
import { generateNarrative, EMPTY_NARRATIVE, type Narrative } from './narrative'
import { renderReportPdf } from './pdf'
import { buildReportXlsx } from './xlsx'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

const BUCKET = 'engagement-reports'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DAILY_LIMIT = 10 // per engagement per day — stops runaway regeneration

export type ReportKind = 'weekly_internal' | 'weekly_client' | 'monthly_client'

/** Resolve the period for a kind when not explicitly supplied. Monthly reports use
 *  the engagement's previous BILLING month (e.g. 15 Aug to 14 Sep) when the basis is
 *  known, else the previous calendar month. */
export function defaultPeriod(kind: ReportKind, basis?: BillingPeriodBasis): { start: string; end: string } {
  if (kind === 'monthly_client') {
    if (basis) {
      const p = previousBillingPeriod(basis)
      return { start: p.start, end: p.end }
    }
    return londonMonthRange(-1)
  }
  return londonWeekRange(0) // current week
}

export type ReportPreset = {
  id: 'this_week' | 'last_week' | 'this_month' | 'last_month'
  kind: ReportKind
  label: string
  start: string
  end: string
}

/**
 * The four one-click periods. Weeks run Monday to Sunday (London). Months follow
 * the engagement's billing month when it has one (e.g. 15th to 14th), else the
 * calendar month. "This month" runs to today, so a mid-month update is honest.
 */
export function reportPresets(basis?: BillingPeriodBasis | null): ReportPreset[] {
  const today = londonTodayIso()
  const thisWeek = londonWeekRange(0)
  const lastWeek = londonWeekRange(-1)
  const hasBasis = Boolean(basis?.start_date || basis?.billing_month_start_day)
  const thisMonth = hasBasis && basis ? currentBillingPeriod(basis) : londonMonthRange(0)
  const lastMonth = hasBasis && basis ? previousBillingPeriod(basis) : londonMonthRange(-1)
  return [
    { id: 'this_week', kind: 'weekly_client', label: 'This week', start: thisWeek.start, end: thisWeek.end },
    { id: 'last_week', kind: 'weekly_client', label: 'Last week', start: lastWeek.start, end: lastWeek.end },
    { id: 'this_month', kind: 'monthly_client', label: 'This month so far', start: thisMonth.start, end: today < thisMonth.end ? today : thisMonth.end },
    { id: 'last_month', kind: 'monthly_client', label: 'Last month', start: lastMonth.start, end: lastMonth.end },
  ]
}

function pdfPath(engagementId: string, reportId: string) {
  return `${engagementId}/${reportId}/report.pdf`
}
function xlsxPath(engagementId: string, reportId: string) {
  return `${engagementId}/${reportId}/timesheet.xlsx`
}

async function uploadArtifacts(
  supabase: SupabaseClient,
  engagementId: string,
  reportId: string,
  data: ReportData,
  narrative: Narrative,
  spine: EngagementPeriodSpine,
  kind: ReportKind
) {
  const [pdf, xlsx] = await Promise.all([renderReportPdf(data, narrative, spine, kind), buildReportXlsx(data)])
  const pPath = pdfPath(engagementId, reportId)
  const xPath = xlsxPath(engagementId, reportId)
  const up1 = await supabase.storage.from(BUCKET).upload(pPath, pdf, { contentType: 'application/pdf', upsert: true })
  if (up1.error) throw new Error(up1.error.message || 'Failed to upload PDF')
  const up2 = await supabase.storage.from(BUCKET).upload(xPath, xlsx, { contentType: XLSX_MIME, upsert: true })
  if (up2.error) throw new Error(up2.error.message || 'Failed to upload timesheet')
  return { pPath, xPath }
}

/**
 * Generate (or regenerate) a draft report for an engagement + period: gather
 * data → LLM narrative → render PDF + XLSX → upload → upsert the row. Idempotent
 * per (engagement, kind, period_start). Returns the report id.
 *
 * Never sends. Recipients are NOT auto-populated (a draft must be reviewed and
 * recipients explicitly added before send — see the review screen).
 */
export async function generateEngagementReport(
  input: { engagementId: string; kind: ReportKind; periodStart?: string; periodEnd?: string },
  client?: SupabaseClient
): Promise<string> {
  const supabase = client ?? (await createClient())
  const admin = await requireAdmin(supabase)

  let period: { start: string; end: string }
  if (input.periodStart && input.periodEnd) {
    period = { start: input.periodStart, end: input.periodEnd }
  } else {
    const { data: basis } = await supabase
      .from('engagements')
      .select('start_date, billing_month_start_day')
      .eq('id', input.engagementId)
      .maybeSingle()
    period = defaultPeriod(input.kind, (basis as BillingPeriodBasis | null) ?? undefined)
  }

  // Rate limit (per engagement per day).
  const since = new Date()
  since.setHours(0, 0, 0, 0)
  const { count } = await supabase
    .from('engagement_reports')
    .select('id', { count: 'exact', head: true })
    .eq('engagement_id', input.engagementId)
    .gte('created_at', since.toISOString())
  if ((count ?? 0) >= DAILY_LIMIT) {
    throw new Error(`Report generation limit reached for this engagement today (${DAILY_LIMIT}/day).`)
  }

  // gatherReportData drives the hours numbers + the XLSX timesheet; the spine is
  // the factual floor for the PDF task lists and the narrative payload.
  const data = await gatherReportData(input.engagementId, period.start, period.end, supabase)
  const spine = await buildEngagementPeriodReport(input.engagementId, period.start, period.end, {}, supabase)

  // Idempotent per (engagement, kind, period_start): reuse an existing draft and
  // keep what the reviewer already took out of it.
  const { data: existing } = await supabase
    .from('engagement_reports')
    .select('id, status, spine_json')
    .eq('engagement_id', input.engagementId)
    .eq('kind', input.kind)
    .eq('period_start', period.start)
    .maybeSingle()
  if (existing?.status === 'sent') {
    throw new Error('A report for this period has already been sent. Open it from the list instead.')
  }
  spine.hidden = ((existing?.spine_json as EngagementPeriodSpine | null)?.hidden ?? []).slice()

  let narrative: Narrative
  let narrativeError: string | null = null
  try {
    narrative = await generateNarrative(spine)
  } catch (err) {
    // The narrative failed or was REJECTED by the C3 gate (cited a figure not in
    // the spine). Don't ship silent prose — the PDF still renders the factual spine
    // lists, and the reason is recorded so the review screen shows the banner.
    narrative = EMPTY_NARRATIVE
    narrativeError = err instanceof Error ? err.message : 'Narrative generation failed'
  }

  const numbers = {
    total_hours: data.hours_summary.total,
    billable_hours: data.hours_summary.billable,
    total_value_gbp: data.engagement.is_billable ? data.totals.value_gbp : 0,
    task_count_completed: spine.completed.length,
    narrative_error: narrativeError,
    spine_json: spine,
  }

  let reportId: string
  if (existing) {
    reportId = existing.id as string
    const { error } = await supabase
      .from('engagement_reports')
      .update({ narrative_json: narrative, narrative_edited: null, period_end: period.end, ...numbers })
      .eq('id', reportId)
    if (error) throw new Error(error.message || 'Failed to update report')
  } else {
    const { data: row, error } = await supabase
      .from('engagement_reports')
      .insert({
        engagement_id: input.engagementId,
        kind: input.kind,
        period_start: period.start,
        period_end: period.end,
        status: 'draft',
        narrative_json: narrative,
        created_by: admin.id,
        ...numbers,
      })
      .select('id')
      .single()
    if (error) throw new Error(error.message || 'Failed to create report')
    reportId = row.id as string
  }

  const { pPath, xPath } = await uploadArtifacts(supabase, input.engagementId, reportId, data, narrative, spine, input.kind)
  await supabase.from('engagement_reports').update({ pdf_storage_path: pPath, xlsx_storage_path: xPath }).eq('id', reportId)

  return reportId
}

/**
 * Re-render the PDF from the current (edited) narrative after a save. The XLSX is
 * data-only and unaffected by narrative edits, so it's left as-is.
 */
export async function rerenderReportPdf(reportId: string, client?: SupabaseClient): Promise<void> {
  const supabase = client ?? (await createClient())
  await requireAdmin(supabase)

  const { data: report, error } = await supabase
    .from('engagement_reports')
    .select('id, engagement_id, kind, period_start, period_end, narrative_json, narrative_edited, spine_json')
    .eq('id', reportId)
    .maybeSingle()
  if (error || !report) throw new Error('Report not found')

  const data = await gatherReportData(report.engagement_id as string, report.period_start as string, report.period_end as string, supabase)
  // Render from the STORED spine (reproducible); fall back to recomputing for any
  // pre-Stage-C report that has no snapshot.
  const spine = (report.spine_json as EngagementPeriodSpine | null)
    ?? (await buildEngagementPeriodReport(report.engagement_id as string, report.period_start as string, report.period_end as string, {}, supabase))
  const narrative = (report.narrative_edited as Narrative | null) ?? (report.narrative_json as Narrative | null) ?? EMPTY_NARRATIVE
  const pdf = await renderReportPdf(data, narrative, spine, report.kind as ReportKind)
  const up = await supabase.storage.from(BUCKET).upload(pdfPath(report.engagement_id as string, reportId), pdf, { contentType: 'application/pdf', upsert: true })
  if (up.error) throw new Error(up.error.message || 'Failed to re-render PDF')
}

/**
 * Change the stored spine of a draft (hide or show an item, reword a time entry)
 * and re-render the PDF from it. The spine is the report's snapshot, so this is
 * the edit: numbers and narrative are untouched.
 */
export async function updateReportSpine(
  reportId: string,
  mutate: (spine: EngagementPeriodSpine) => void,
  client?: SupabaseClient
): Promise<void> {
  const supabase = client ?? (await createClient())
  await requireAdmin(supabase)
  const { data: report, error } = await supabase
    .from('engagement_reports')
    .select('id, status, spine_json')
    .eq('id', reportId)
    .maybeSingle()
  if (error || !report) throw new Error('Report not found')
  if (report.status === 'sent') throw new Error('This report has been sent and can no longer be edited.')
  const spine = report.spine_json as EngagementPeriodSpine | null
  if (!spine) throw new Error('This report was made before editing was possible. Regenerate it first.')
  mutate(spine)
  const { error: upErr } = await supabase.from('engagement_reports').update({ spine_json: spine }).eq('id', reportId)
  if (upErr) throw new Error(upErr.message || 'Failed to save the report')
  await rerenderReportPdf(reportId, supabase)
}

/** Mint a fresh 1-hour signed URL for an artifact path (preview/download). */
export async function signedReportUrl(path: string, client?: SupabaseClient): Promise<string | null> {
  const supabase = client ?? (await createClient())
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}
