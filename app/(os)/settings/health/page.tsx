import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { SettingsPill } from '@/components/os/settings/SettingsCard'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import type { BackupSummary, CronStatus, HealthProblem } from '@/lib/monitoring/core'
import { resolveErrorAction, runHealthCheckAction } from './actions'

export const metadata = { title: 'System health' }
export const dynamic = 'force-dynamic'

type ErrorRow = {
  id: string
  source: string
  route: string | null
  message: string
  digest: string | null
  occurrences: number
  last_seen_at: string
  resolved_at: string | null
}

type CheckRow = {
  checked_at: string
  ok: boolean
  problems: HealthProblem[]
  backups: BackupSummary | null
  crons: CronStatus[]
}

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : 'Never'

const CRON_TONE: Record<CronStatus['state'], 'green' | 'amber' | 'red' | 'grey'> = { ok: 'green', late: 'amber', failing: 'red', never: 'grey', paused: 'grey' }
const CRON_LABEL: Record<CronStatus['state'], string> = { ok: 'Healthy', late: 'Late', failing: 'Failing', never: 'No runs yet', paused: 'Paused' }

export default async function HealthSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const [{ data: errors, error: errorsError }, { data: check }] = await Promise.all([
    supabase
      .from('app_errors')
      .select('id, source, route, message, digest, occurrences, last_seen_at, resolved_at')
      .order('last_seen_at', { ascending: false })
      .limit(30),
    supabase.from('health_checks').select('checked_at, ok, problems, backups, crons').order('checked_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  const last = check as CheckRow | null
  const open = ((errors ?? []) as ErrorRow[]).filter((e) => !e.resolved_at)
  const resolved = ((errors ?? []) as ErrorRow[]).filter((e) => e.resolved_at)

  if (errorsError) {
    return (
      <div className="space-y-5">
        <SectionHeading slug="health" />
        <SettingsCard title="Not set up yet" status={<SettingsPill tone="amber">SQL needed</SettingsPill>}>
          <p className="text-sm text-[color:var(--text-2)]">
            Run <code>supabase/migrations/20261208200000_reliability.sql</code> in the Supabase SQL editor, then reload this page.
          </p>
        </SettingsCard>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeading slug="health" />
        <form action={runHealthCheckAction} className="mb-5">
          <button type="submit" className="btn btn-secondary btn-sm">
            Run check now
          </button>
        </form>
      </div>

      <SettingsCard
        title="Last health check"
        description={last ? `Ran ${when(last.checked_at)}. Runs daily at 06:40 UTC and emails you when something is wrong, plus an all-clear every Monday.` : 'No check has run yet. It runs daily, or press Run check now.'}
        status={last ? <SettingsPill tone={last.ok ? 'green' : 'red'}>{last.ok ? 'All good' : `${last.problems.length} problem${last.problems.length === 1 ? '' : 's'}`}</SettingsPill> : undefined}
      >
        {last && last.problems.length > 0 ? (
          <ul className="space-y-2 text-sm">
            {last.problems.map((p, i) => (
              <li key={i} className="flex gap-2">
                <span className={`status-badge no-dot shrink-0 ${p.level === 'critical' ? 'status-red' : 'status-amber'}`}>{p.level === 'critical' ? 'Critical' : 'Warning'}</span>
                <span>{p.message}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {last?.backups ? (
          <p className="mt-3 text-sm text-[color:var(--text-2)]">
            {last.backups.checked
              ? `Newest Supabase backup: ${when(last.backups.latestCompletedAt)} (${last.backups.completedCount} kept${last.backups.pitrEnabled ? ', point-in-time recovery on' : ''}).`
              : 'Backups not checked: add SUPABASE_ACCESS_TOKEN in Vercel.'}
          </p>
        ) : null}
      </SettingsCard>

      <SettingsCard title={`Open errors (${open.length})`} description="Each distinct error emails you once, then at most once an hour while it keeps happening. Resolve it once fixed; it reopens if it comes back." flush>
        {open.length === 0 ? (
          <p className="px-6 py-4 text-sm text-[color:var(--text-2)]">No open errors.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Where</th>
                  <th>Error</th>
                  <th>Seen</th>
                  <th>Last</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {open.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap text-sm">
                      <span className="status-badge no-dot status-grey mr-2">{e.source}</span>
                      {e.route ?? ''}
                    </td>
                    <td className="min-w-[260px] text-sm">
                      {e.message}
                      {e.digest ? <span className="os-mono block text-xs text-[color:var(--text-3)]">Ref {e.digest}</span> : null}
                    </td>
                    <td className="td-num">{e.occurrences}</td>
                    <td className="td-num whitespace-nowrap">{when(e.last_seen_at)}</td>
                    <td className="text-right">
                      <form action={resolveErrorAction}>
                        <input type="hidden" name="id" value={e.id} />
                        <button type="submit" className="btn btn-secondary btn-sm">
                          Resolve
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsCard>

      <SettingsCard title="Cron jobs" description="Every scheduled job reports in when it runs. Late means it missed at least two runs." flush>
        {last?.crons?.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Schedule</th>
                  <th>Status</th>
                  <th>Last success</th>
                </tr>
              </thead>
              <tbody>
                {last.crons.map((c) => (
                  <tr key={c.job}>
                    <td className="text-sm font-semibold">{c.job}</td>
                    <td className="os-mono text-xs">{c.schedule}</td>
                    <td>
                      <SettingsPill tone={CRON_TONE[c.state]}>{CRON_LABEL[c.state]}</SettingsPill>
                      {c.state === 'failing' && c.lastError ? <span className="block text-xs text-[color:var(--text-3)]">{c.lastError.slice(0, 140)}</span> : null}
                    </td>
                    <td className="td-num whitespace-nowrap">{when(c.lastOkAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-6 py-4 text-sm text-[color:var(--text-2)]">Shown after the first health check.</p>
        )}
      </SettingsCard>

      {resolved.length ? (
        <SettingsCard title="Recently resolved" flush>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {resolved.slice(0, 10).map((e) => (
              <li key={e.id} className="px-6 py-2">
                <span className="text-[color:var(--text-3)]">{when(e.resolved_at)}</span> · {e.route ?? e.source}: {e.message}
              </li>
            ))}
          </ul>
        </SettingsCard>
      ) : null}
    </div>
  )
}
