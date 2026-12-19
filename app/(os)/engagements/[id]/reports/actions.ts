'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/auth/roles'
import { buildEngagementPeriodReport, type EngagementPeriodSpine } from '@/lib/reports/period-spine'
import { generateNarrative, NarrativeSchema, EMPTY_NARRATIVE } from '@/lib/reports/narrative'
import { generateEngagementReport, rerenderReportPdf, reportPresets, updateReportSpine, type ReportKind, type ReportPreset } from '@/lib/reports/generate'
import type { BillingPeriodBasis } from '@/lib/engagements/periods'
import { sendReport } from '@/lib/reports/send'

const VALID_KINDS: ReportKind[] = ['weekly_client', 'monthly_client', 'weekly_internal']

/** Generate a draft report and route to its review screen. An explicit period
 *  overrides the kind's default (this week / previous billing month) — pass both dates. */
export async function generateReportAction(
  engagementId: string,
  kind: ReportKind,
  period?: { start?: string; end?: string }
): Promise<{ error?: string }> {
  if (!VALID_KINDS.includes(kind)) return { error: 'Unknown report kind' }
  const periodStart = period?.start?.trim() || undefined
  const periodEnd = period?.end?.trim() || undefined
  if ((periodStart && !periodEnd) || (!periodStart && periodEnd)) {
    return { error: 'Enter both a start and end date, or leave both blank for the default period.' }
  }
  if (periodStart && periodEnd && periodStart > periodEnd) {
    return { error: 'The start date must be on or before the end date.' }
  }
  let reportId: string
  try {
    reportId = await generateEngagementReport({ engagementId, kind, periodStart, periodEnd })
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to generate report' }
  }
  revalidatePath(`/engagements/${engagementId}/reports`)
  redirect(`/engagements/${engagementId}/reports/${reportId}`)
}

/** One click: build the report for a named period and open it. */
export async function generatePresetReportAction(engagementId: string, presetId: ReportPreset['id']): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data: basis } = await supabase
    .from('engagements')
    .select('start_date, billing_month_start_day')
    .eq('id', engagementId)
    .maybeSingle()
  const preset = reportPresets((basis as BillingPeriodBasis | null) ?? null).find((p) => p.id === presetId)
  if (!preset) return { error: 'Unknown report period' }
  return generateReportAction(engagementId, preset.kind, { start: preset.start, end: preset.end })
}

async function loadReport(reportId: string) {
  const supabase = await createClient()
  await requireAdmin(supabase)
  const { data, error } = await supabase
    .from('engagement_reports')
    .select('id, engagement_id, kind, period_start, period_end, status, narrative_json, narrative_edited')
    .eq('id', reportId)
    .maybeSingle()
  if (error || !data) throw new Error('Report not found')
  if (data.status === 'sent') throw new Error('This report has been sent and can no longer be edited.')
  return { supabase, report: data }
}

/** Save user-edited narrative prose; re-render the PDF from it. */
export async function saveNarrativeAction(reportId: string, narrative: unknown): Promise<{ error?: string }> {
  const parsed = NarrativeSchema.safeParse(narrative)
  if (!parsed.success) return { error: 'The edited report is missing required sections.' }
  try {
    const { supabase, report } = await loadReport(reportId)
    await supabase.from('engagement_reports').update({ narrative_edited: parsed.data, narrative_error: null }).eq('id', reportId)
    await rerenderReportPdf(reportId, supabase)
    revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to save' }
  }
}

/**
 * Re-run the narrative from the spine. On a C3 rejection (or LLM miss) we DON'T
 * silently fall back: the reason is written to narrative_error and shown as the
 * review banner, the PDF re-renders with the factual spine and no prose.
 */
export async function regenerateFullAction(reportId: string): Promise<{ error?: string }> {
  try {
    const { supabase, report } = await loadReport(reportId)
    const { data: prev } = await supabase.from('engagement_reports').select('spine_json').eq('id', reportId).maybeSingle()
    const spine = await buildEngagementPeriodReport(
      report.engagement_id as string, report.period_start as string, report.period_end as string, {}, supabase
    )
    // Keep what the reviewer took out.
    spine.hidden = ((prev?.spine_json as EngagementPeriodSpine | null)?.hidden ?? []).slice()
    try {
      const fresh = await generateNarrative(spine)
      await supabase.from('engagement_reports').update({ narrative_edited: fresh, narrative_error: null, spine_json: spine }).eq('id', reportId)
      await rerenderReportPdf(reportId, supabase)
      revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
      return {}
    } catch (genErr) {
      const reason = genErr instanceof Error ? genErr.message : 'Narrative generation failed'
      await supabase.from('engagement_reports').update({ narrative_edited: EMPTY_NARRATIVE, narrative_error: reason, spine_json: spine }).eq('id', reportId)
      await rerenderReportPdf(reportId, supabase)
      revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
      return { error: reason }
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to regenerate' }
  }
}

/** Send the report to its recipients (PDF + XLSX attached). Requires a human click. */
export async function sendReportAction(reportId: string): Promise<{ error?: string; sent?: boolean }> {
  try {
    const { report } = await loadReport(reportId) // also blocks if already sent
    await sendReport(reportId)
    revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
    revalidatePath(`/engagements/${report.engagement_id}/reports`)
    return { sent: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to send' }
  }
}

/** Update the explicit recipient list (the user must add these before send). */
export async function setRecipientsAction(reportId: string, emails: string[]): Promise<{ error?: string }> {
  const clean = Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))))
  try {
    const { supabase, report } = await loadReport(reportId)
    await supabase.from('engagement_reports').update({ recipient_emails: clean }).eq('id', reportId)
    revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to update recipients' }
  }
}

/** Take one item (task, meeting, call or email) out of the report, or put it back. */
export async function setReportItemHiddenAction(reportId: string, key: string, hidden: boolean): Promise<{ error?: string }> {
  try {
    const { report } = await loadReport(reportId)
    await updateReportSpine(reportId, (spine) => {
      const set = new Set(spine.hidden ?? [])
      if (hidden) set.add(key)
      else set.delete(key)
      spine.hidden = [...set].sort()
    })
    revalidatePath(`/engagements/${report.engagement_id}/reports/${reportId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to update the report' }
  }
}

const MAX_WORDING = 300

/**
 * Set the client-facing wording for time entries. Saved on the entry itself
 * (time_entries.client_description), so every later report and timesheet uses it,
 * and copied into this report's snapshot.
 */
async function applyTimeWording(reportId: string, wording: Map<string, string>): Promise<string> {
  const { supabase, report } = await loadReport(reportId)
  const spine = (await supabase.from('engagement_reports').select('spine_json').eq('id', reportId).maybeSingle()).data?.spine_json as EngagementPeriodSpine | null
  const inReport = new Set((spine?.time_log ?? []).map((t) => t.key))
  for (const [id, text] of wording) {
    if (!inReport.has(id)) throw new Error('That time entry is not part of this report.')
    const { error } = await supabase
      .from('time_entries')
      .update({ client_description: text || null })
      .eq('id', id)
      .eq('engagement_id', report.engagement_id as string)
    if (error) throw new Error(error.message || 'Failed to save the wording')
  }
  await updateReportSpine(reportId, (sp) => {
    for (const t of sp.time_log ?? []) {
      if (!wording.has(t.key)) continue
      const text = wording.get(t.key) ?? ''
      t.description = text || null
    }
    sp.unattributed = {
      count: (sp.time_log ?? []).filter((t) => !t.description).length,
      hours: Math.round((sp.time_log ?? []).filter((t) => !t.description).reduce((n, t) => n + t.hours, 0) * 100) / 100,
    }
  }, supabase)
  return report.engagement_id as string
}

export async function setTimeWordingAction(reportId: string, entryId: string, text: string): Promise<{ error?: string }> {
  const clean = text.trim().replace(/\s+/g, ' ').slice(0, MAX_WORDING)
  try {
    const engagementId = await applyTimeWording(reportId, new Map([[entryId, clean]]))
    revalidatePath(`/engagements/${engagementId}/reports/${reportId}`)
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to save the wording' }
  }
}

/** Use my own time notes as the client wording for every entry that has none yet. */
export async function copyNotesToWordingAction(reportId: string): Promise<{ error?: string; updated?: number }> {
  try {
    const { supabase } = await loadReport(reportId)
    const spine = (await supabase.from('engagement_reports').select('spine_json').eq('id', reportId).maybeSingle()).data?.spine_json as EngagementPeriodSpine | null
    const missing = (spine?.time_log ?? []).filter((t) => !t.description).map((t) => t.key)
    if (!missing.length) return { updated: 0 }
    const { data: rows, error } = await supabase.from('time_entries').select('id, description').in('id', missing)
    if (error) throw new Error(error.message)
    const wording = new Map<string, string>()
    for (const r of (rows ?? []) as Array<{ id: string; description: string | null }>) {
      const text = (r.description ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_WORDING)
      if (text) wording.set(r.id, text)
    }
    if (!wording.size) return { updated: 0 }
    const engagementId = await applyTimeWording(reportId, wording)
    revalidatePath(`/engagements/${engagementId}/reports/${reportId}`)
    return { updated: wording.size }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to copy the notes' }
  }
}
