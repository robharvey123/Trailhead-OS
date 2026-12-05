// Emails a saved report as PDF and Excel. Server only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getCompanySettings } from '@/lib/company-settings'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { appOrigin } from '@/lib/site'
import { loadYearEnd } from '../ledger-data'
import { monthsBetween } from '../series'
import { reportDef } from './catalogue'
import { parseDimensionFilter } from './dimensions'
import { formatCell } from './format'
import { mainRange, parsePeriodSpec, specParams } from './period'
import { renderReportPdf } from './pdf'
import { parseGroupBy, parseLedgerFilter, runReport } from './run'
import { savedHref, type SavedReport } from './saved'
import { sendSpec } from './schedule'
import type { ReportTable } from './types'
import { buildReportXlsx } from './xlsx'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/** The totals of a report, for the body of the email. */
function summaryRows(table: ReportTable): string {
  const picked = table.rows.filter((r) => r.kind === 'total' || r.kind === 'subtotal').slice(0, 12)
  if (picked.length === 0) return ''
  const head = table.columns
    .slice(0, 4)
    .map((c) => `<th style="text-align:right;padding:4px 8px;color:#6B7280;font-weight:600">${esc(c.label)}</th>`)
    .join('')
  const body = picked
    .map(
      (r) =>
        `<tr><td style="padding:4px 8px;font-weight:${r.kind === 'total' ? 700 : 400}">${esc(r.label)}</td>${table.columns
          .slice(0, 4)
          .map((c, i) => `<td style="text-align:right;padding:4px 8px">${esc(formatCell(r.cells[i] ?? null, c.format, r))}</td>`)
          .join('')}</tr>`
    )
    .join('')
  return `<table style="border-collapse:collapse;font-size:13px;margin:12px 0"><tr><th></th>${head}</tr>${body}</table>`
}

export async function deliverSavedReport(db: SupabaseClient, saved: SavedReport, sendOn: string): Promise<{ ok: true; sentTo: string[] } | { ok: false; error: string }> {
  if (saved.recipients.length === 0) return { ok: false, error: 'No recipients' }
  if (!resend) return { ok: false, error: 'Email is not set up (RESEND_API_KEY)' }

  const def = reportDef(saved.reportKey)
  const { yearEnd } = await loadYearEnd(db)
  const spec = sendSpec(parsePeriodSpec(saved.params, sendOn, def.defaults), sendOn, saved.params.rolling === '1', yearEnd)
  const options = { spec, filter: parseLedgerFilter(saved.params), dims: parseDimensionFilter(saved.params), by: parseGroupBy(saved.params.by) }
  const [result, settings] = await Promise.all([runReport(db, saved.reportKey, options), getCompanySettings(db)])
  if (!result.ok) return { ok: false, error: result.error }
  const { table, ctx, lookups } = result
  const companyName = settings.company_name || 'Trailhead Holdings Ltd'
  const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).format(new Date(`${sendOn}T12:00:00Z`))
  const range = mainRange(spec, ctx.yearEnd)
  const fileBase = `${saved.name.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').toLowerCase()}-${def.basis === 'period' ? `${range.from}-to-${range.to}` : range.to}`

  const attachments: Array<{ filename: string; content: string }> = []
  if (saved.formats.includes('pdf')) {
    attachments.push({ filename: `${fileBase}.pdf`, content: (await renderReportPdf(table, companyName, stamp)).toString('base64') })
  }
  if (saved.formats.includes('xlsx')) {
    let monthly = null
    if (def.monthlySheet && spec.compare !== 'months' && monthsBetween(range.from, range.to).length > 1) {
      const m = await runReport(db, saved.reportKey, { ...options, spec: { ...spec, compare: 'months' }, ctx, lookups })
      if (m.ok) monthly = m.table
    }
    const xlsx = await buildReportXlsx({ table, monthly, accounts: ctx.accounts, companyName, generatedAt: stamp })
    attachments.push({ filename: `${fileBase}.xlsx`, content: xlsx.toString('base64') })
  }

  // Link to the period that was sent, not whatever is current when it is opened.
  const fixed: Record<string, string> = { ...saved.params, ...specParams(spec) }
  delete fixed.rolling
  const link = `${appOrigin()}${savedHref({ ...saved, params: fixed })}`
  const warnings = table.warnings.map((w) => `<p style="color:#B45309;margin:4px 0">${esc(w)}</p>`).join('')
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#1A1A1A;font-size:14px">
<p style="font-size:18px;font-weight:700;margin:0 0 4px">${esc(saved.name)}</p>
<p style="color:#6B7280;margin:0 0 12px">${esc(table.subtitle)}</p>
${warnings}
${summaryRows(table)}
<p>The full report is attached${attachments.length > 1 ? ' as PDF and Excel' : ''}. <a href="${esc(link)}">Open it in Trailhead OS</a>.</p>
<p style="color:#6B7280;font-size:12px">${esc(companyName)}. Sent by Trailhead OS Books.</p>
</div>`

  const { error } = await resend.emails.send({
    from: DEFAULT_RESEND_FROM,
    to: saved.recipients,
    subject: `${saved.name}: ${table.subtitle}`,
    html,
    attachments,
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true, sentTo: saved.recipients }
}
