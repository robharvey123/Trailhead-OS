import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import GenerateReportControls from '@/components/os/engagements/GenerateReportControls'
import { ReportPresetCards } from '@/components/os/engagements/ReportPresetButtons'
import { shortRange } from '@/lib/reports/format'
import PageHeader from '@/components/ui/PageHeader'
import { reportPresets } from '@/lib/reports/generate'
import type { BillingPeriodBasis } from '@/lib/engagements/periods'
import type { EngagementPeriodSpine } from '@/lib/reports/period-spine'

export const metadata = { title: 'Client reports' }

export const dynamic = 'force-dynamic'

const KIND_LABEL: Record<string, string> = {
  weekly_client: 'Weekly',
  monthly_client: 'Monthly',
  weekly_internal: 'Internal',
}

const STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Ready to send', tone: 'status-amber' },
  sent: { label: 'Sent', tone: 'status-green' },
  archived: { label: 'Archived', tone: 'status-grey' },
}

function hrs(n: number | null | undefined): string {
  if (n == null) return '-'
  const r = Math.round(Number(n) * 10) / 10
  return `${r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)}h`
}

export default async function EngagementReportsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  const { data: engagement } = await supabase
    .from('engagements')
    .select('id, name, code, start_date, billing_month_start_day, end_client:accounts!end_client_account_id(name)')
    .eq('id', id)
    .maybeSingle()
  if (!engagement) notFound()

  const isAdmin = roleIsAdmin(profile.role)
  const { data: reports } = isAdmin
    ? await supabase
        .from('engagement_reports')
        .select('id, kind, period_start, period_end, status, total_hours, task_count_completed, sent_at, created_at, spine_json')
        .eq('engagement_id', id)
        .order('period_start', { ascending: false })
    : { data: [] }

  const presets = reportPresets(engagement as unknown as BillingPeriodBasis)
  const client = (Array.isArray(engagement.end_client) ? engagement.end_client[0] : engagement.end_client) as { name: string } | null

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: `/engagements/${id}`, label: engagement.name as string }}
        eyebrow="Reports"
        title="Client reports"
        count={reports?.length ? reports.length : undefined}
        description={`What happened, every hour logged and the position to date${client ? ` for ${client.name}` : ''}, as a PDF ready to send.`}
      />

      {!isAdmin ? (
        <p className="text-sm text-[var(--text-3)]">Reports are available to admins.</p>
      ) : (
        <>
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="os-label">Create a report</h2>
              <details className="group text-right">
                <summary className="cursor-pointer list-none text-xs font-semibold text-[var(--accent-strong)] hover:underline">Pick other dates</summary>
                <div className="mt-2">
                  <GenerateReportControls engagementId={id} />
                </div>
              </details>
            </div>
            <ReportPresetCards engagementId={id} presets={presets} />
          </section>

          <section className="space-y-3">
            <h2 className="os-label">Past reports</h2>
            {!reports || reports.length === 0 ? (
              <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">
                No reports yet. Pick a period above and the report is built in one go.
              </div>
            ) : (
              <div className="os-card overflow-x-auto p-0">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th className="text-right!">Hours</th>
                      <th className="text-right!">Tasks done</th>
                      <th className="text-right!">Meetings and contact</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => {
                      const spine = r.spine_json as EngagementPeriodSpine | null
                      const hidden = new Set(spine?.hidden ?? [])
                      const contact = spine
                        ? [...spine.meetings, ...(spine.touchpoints ?? [])].filter((m) => !m.key || !hidden.has(m.key)).length
                        : null
                      const status = STATUS[r.status as string] ?? { label: r.status as string, tone: 'status-grey' }
                      return (
                        <tr key={r.id} className="row-link">
                          <td className="td-name">
                            <Link href={`/engagements/${id}/reports/${r.id}`} className="whitespace-nowrap text-[var(--text)] no-underline">
                              {shortRange(r.period_start as string, r.period_end as string)}
                            </Link>
                            <div className="td-sub">{new Date(`${r.period_start}T00:00:00Z`).getUTCFullYear()}</div>
                          </td>
                          <td>{KIND_LABEL[r.kind as string] ?? r.kind}</td>
                          <td>
                            <span className={`status-badge whitespace-nowrap ${status.tone}`}>{status.label}</span>
                            {r.sent_at ? <div className="td-sub">{new Date(r.sent_at as string).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div> : null}
                          </td>
                          <td className="td-num text-right">{hrs(r.total_hours as number | null)}</td>
                          <td className="td-num text-right">{r.task_count_completed ?? '-'}</td>
                          <td className="td-num text-right">{contact ?? '-'}</td>
                          <td className="text-right text-xs! font-semibold text-[var(--accent-strong)]!">{r.status === 'draft' ? 'Review and send ›' : 'Open ›'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
