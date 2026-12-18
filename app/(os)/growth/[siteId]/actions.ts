'use server'

import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { sendEmail } from '@/lib/google/gmail'
import { loadClientReport, renderClientReportPdf } from '@/lib/growth/client-report'
import { clientReportFilename } from '@/lib/growth/client-report-data'
import { GOAL_METRICS } from '@/lib/growth/goals'

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Split a typed list of addresses on commas, semicolons or spaces. */
function parseAddresses(raw: string): { ok: string[]; bad: string[] } {
  const parts = raw.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean)
  return { ok: parts.filter((p) => EMAIL.test(p)), bad: parts.filter((p) => !EMAIL.test(p)) }
}

/**
 * Email the client search report PDF from Rob's Gmail. Only ever runs from
 * the Send button on the site page, to the addresses typed in the form.
 */
export async function emailClientReportAction(siteId: string, formData: FormData) {
  await requireAdmin()
  const back = (key: 'notice' | 'error', msg: string) => redirect(`/growth/${siteId}?${key}=${encodeURIComponent(msg)}#client-report`)

  const to = parseAddresses(String(formData.get('to') ?? ''))
  const cc = parseAddresses(String(formData.get('cc') ?? ''))
  const subject = String(formData.get('subject') ?? '').trim()
  const message = String(formData.get('message') ?? '').trim()

  if (to.ok.length === 0) back('error', 'Add at least one email address to send the report to.')
  if (to.bad.length + cc.bad.length > 0) back('error', `These don't look like email addresses: ${[...to.bad, ...cc.bad].join(', ')}`)
  if (!subject || /[\r\n]/.test(subject) || subject.length > 200) back('error', 'Add a subject line (one line, up to 200 characters).')
  if (message.length > 5000) back('error', 'Keep the message under 5,000 characters.')

  let sentTo = ''
  try {
    const supabase = (await createClient()) as unknown as SupabaseClient
    const report = await loadClientReport(supabase, siteId)
    const pdf = await renderClientReportPdf(report)

    const paragraphs = message
      ? message.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
      : ''
    const list = (title: string, lines: string[]) =>
      lines.length ? `<p><strong>${title}</strong></p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''
    const highlights =
      list('Finding you in Google', report.summary) + list('What visitors did on the site', report.visitors?.summary ?? [])
    const body = `${paragraphs}${highlights}<p>The full report is attached as a PDF.</p>`

    await sendEmail({
      to: to.ok.join(', '),
      cc: cc.ok.length ? cc.ok.join(', ') : undefined,
      subject,
      body,
      attachments: [
        { filename: clientReportFilename(report.siteName), contentType: 'application/pdf', dataBase64: pdf.toString('base64') },
      ],
    })
    sentTo = to.ok.join(', ')
  } catch (err) {
    back('error', `The report was not sent: ${err instanceof Error ? err.message : 'unknown error'}`)
  }
  back('notice', `Report emailed to ${sentTo} from your Gmail. A copy is in your Sent folder.`)
}

/** Save the site's 6-month goals from the Goals card. A blank target removes that goal. */
export async function saveGoalsAction(siteId: string, formData: FormData) {
  await requireAdmin()
  const back = (key: 'notice' | 'error', msg: string) => redirect(`/growth/${siteId}?${key}=${encodeURIComponent(msg)}#goals`)
  const date = /^\d{4}-\d{2}-\d{2}$/
  const supabase = await createClient()

  const upserts: Array<Record<string, unknown>> = []
  const removals: string[] = []
  for (const metric of GOAL_METRICS) {
    const targetRaw = String(formData.get(`${metric}.target`) ?? '').trim()
    if (targetRaw === '') {
      removals.push(metric)
      continue
    }
    const target = Number(targetRaw)
    const baseline = Number(String(formData.get(`${metric}.baseline`) ?? '').trim() || 0)
    const start = String(formData.get(`${metric}.start`) ?? '')
    const end = String(formData.get(`${metric}.end`) ?? '')
    if (!Number.isFinite(target) || target < 0 || !Number.isFinite(baseline) || baseline < 0) back('error', 'Goals need numbers of 0 or more.')
    if (!date.test(start) || !date.test(end) || end <= start) back('error', 'Each goal needs a start date before its target date.')
    upserts.push({ site_id: siteId, metric, baseline, target, start_date: start, target_date: end, updated_at: new Date().toISOString() })
  }

  if (upserts.length) {
    const { error } = await supabase.from('seo_goals').upsert(upserts, { onConflict: 'site_id,metric' })
    if (error) back('error', `Goals not saved: ${error.message}`)
  }
  if (removals.length) {
    const { error } = await supabase.from('seo_goals').delete().eq('site_id', siteId).in('metric', removals)
    if (error) back('error', `Goals not saved: ${error.message}`)
  }
  back('notice', 'Goals saved.')
}
