import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import PageHeader from '@/components/ui/PageHeader'
import { ReportPresetMenu } from '@/components/os/engagements/ReportPresetButtons'
import { reportPresets } from '@/lib/reports/generate'
import { shortRange } from '@/lib/reports/format'
import { londonWeekRange } from '@/lib/reports/data'
import type { BillingPeriodBasis } from '@/lib/engagements/periods'

export const metadata = { title: 'Client reports' }

export const dynamic = 'force-dynamic'

const OPEN_STATUSES = ['Active', 'Paused', 'Draft']
const KIND_LABEL: Record<string, string> = { weekly_client: 'Weekly', monthly_client: 'Monthly', weekly_internal: 'Internal' }
const STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Ready to send', tone: 'status-amber' },
  sent: { label: 'Sent', tone: 'status-green' },
  archived: { label: 'Archived', tone: 'status-grey' },
}

function hrs(n: number): string {
  const r = Math.round(n * 10) / 10
  return `${r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)}h`
}

type EngRow = {
  id: string
  name: string
  code: string | null
  status: string
  start_date: string | null
  billing_month_start_day: number | null
  end_client: { name: string } | { name: string }[] | null
}
type ReportRow = { id: string; engagement_id: string; kind: string; period_start: string; period_end: string; status: string; sent_at: string | null; total_hours: number | null }

/** Every client engagement in one place: one click to build a report, and what was sent last. */
export default async function ClientReportsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')
  if (!roleIsAdmin(profile.role)) redirect('/dashboard')

  const week = londonWeekRange(0)
  const [engRes, repRes, timeRes] = await Promise.all([
    supabase
      .from('engagements')
      .select('id, name, code, status, start_date, billing_month_start_day, end_client:accounts!end_client_account_id(name)')
      .in('status', OPEN_STATUSES)
      .order('name'),
    supabase
      .from('engagement_reports')
      .select('id, engagement_id, kind, period_start, period_end, status, sent_at, total_hours')
      .in('kind', ['weekly_client', 'monthly_client'])
      .order('period_start', { ascending: false })
      .limit(200),
    supabase
      .from('time_entries')
      .select('engagement_id, duration_minutes')
      .not('engagement_id', 'is', null)
      .eq('is_running', false)
      .gte('entry_date', week.start)
      .lte('entry_date', week.end),
  ])

  const engagements = (engRes.data ?? []) as unknown as EngRow[]
  const reports = (repRes.data ?? []) as ReportRow[]
  const latest = new Map<string, ReportRow>()
  for (const r of reports) if (!latest.has(r.engagement_id)) latest.set(r.engagement_id, r)
  const weekMinutes = new Map<string, number>()
  for (const t of (timeRes.data ?? []) as Array<{ engagement_id: string; duration_minutes: number | null }>) {
    weekMinutes.set(t.engagement_id, (weekMinutes.get(t.engagement_id) ?? 0) + (t.duration_minutes ?? 0))
  }
  const names = new Map(engagements.map((e) => [e.id, e.name]))
  const awaiting = reports.filter((r) => r.status === 'draft')

  // Busiest this week first, then by name.
  engagements.sort((a, b) => (weekMinutes.get(b.id) ?? 0) - (weekMinutes.get(a.id) ?? 0) || a.name.localeCompare(b.name))

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="Client reports"
        count={engagements.length || undefined}
        description="Pick a period on any engagement and the report is built in one go: tasks, meetings, calls and emails, and every hour logged."
      />

      {awaiting.length ? (
        <section className="space-y-3">
          <h2 className="os-label">Ready to send</h2>
          <div className="os-card overflow-x-auto p-0">
            <table className="data-table">
              <tbody>
                {awaiting.slice(0, 10).map((r) => (
                  <tr key={r.id} className="row-link">
                    <td className="td-name">
                      <Link href={`/engagements/${r.engagement_id}/reports/${r.id}`} className="text-[var(--text)] no-underline">
                        {names.get(r.engagement_id) ?? 'Engagement'}
                      </Link>
                      <div className="td-sub">{KIND_LABEL[r.kind] ?? r.kind} · {shortRange(r.period_start, r.period_end)}</div>
                    </td>
                    <td className="td-num text-right">{r.total_hours != null ? hrs(Number(r.total_hours)) : '-'}</td>
                    <td className="text-right text-xs! font-semibold text-[var(--accent-strong)]!">Review and send ›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="os-label">Engagements</h2>
        {engagements.length === 0 ? (
          <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">
            No active engagements.
          </div>
        ) : (
          <div className="os-card overflow-visible p-0">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Engagement</th>
                  <th className="text-right!">This week</th>
                  <th>Last report</th>
                  <th className="text-right!">Create</th>
                </tr>
              </thead>
              <tbody>
                {engagements.map((e) => {
                  const client = (Array.isArray(e.end_client) ? e.end_client[0] : e.end_client)?.name ?? null
                  const last = latest.get(e.id)
                  const status = last ? STATUS[last.status] ?? { label: last.status, tone: 'status-grey' } : null
                  return (
                    <tr key={e.id}>
                      <td className="td-name">
                        <Link href={`/engagements/${e.id}/reports`} className="text-[var(--text)] no-underline hover:text-[var(--accent-strong)]">{e.name}</Link>
                        <div className="td-sub">{[client, e.status !== 'Active' ? e.status : null].filter(Boolean).join(' · ') || ' '}</div>
                      </td>
                      <td className="td-num text-right">{hrs((weekMinutes.get(e.id) ?? 0) / 60)}</td>
                      <td>
                        {last && status ? (
                          <Link href={`/engagements/${e.id}/reports/${last.id}`} className="flex flex-wrap items-center gap-2 text-sm text-[var(--text)] no-underline">
                            <span className="whitespace-nowrap">{KIND_LABEL[last.kind]} · {shortRange(last.period_start, last.period_end)}</span>
                            <span className={`status-badge whitespace-nowrap ${status.tone}`}>{status.label}</span>
                          </Link>
                        ) : (
                          <span className="text-sm text-[var(--text-3)]">None yet</span>
                        )}
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end">
                          <ReportPresetMenu engagementId={e.id} presets={reportPresets(e as unknown as BillingPeriodBasis)} label="Create report" />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
