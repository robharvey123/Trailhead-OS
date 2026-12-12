import Link from 'next/link'
import type { ReactNode } from 'react'
import vercelConfig from '@/vercel.json'
import PageHeader from '@/components/ui/PageHeader'
import SettingsCard, { SettingsPill, type SettingsTone } from '@/components/os/settings/SettingsCard'
import CostRegister from '@/components/os/build/CostRegister'
import CronControls from '@/components/os/build/CronControls'
import DeployControl from '@/components/os/build/DeployControls'
import { costTotals, envChecklist, formatMoney, fxRates, type StackResult, type StackService } from '@/lib/build/core'
import { requireOwnerPage } from '@/lib/build/guard'
import { readGithub, readResend, readSupabase, readVercel } from '@/lib/build/stack'
import { cronExpectations, evaluateCrons, type CronRunRow, type CronStatus } from '@/lib/monitoring/core'
import { deleteServiceAction, promoteAction, redeployAction, rollbackAction, runCronAction, saveServiceAction, setCronPausedAction } from './actions'

export const metadata = { title: 'Build' }
export const dynamic = 'force-dynamic'

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }) : 'Never'

function ago(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

const DEPLOY_TONE: Record<string, SettingsTone> = { READY: 'green', BUILDING: 'amber', QUEUED: 'amber', INITIALIZING: 'amber', ERROR: 'red', CANCELED: 'grey', BLOCKED: 'red', UNKNOWN: 'grey' }
const DEPLOY_LABEL: Record<string, string> = { READY: 'Ready', BUILDING: 'Building', QUEUED: 'Queued', INITIALIZING: 'Starting', ERROR: 'Failed', CANCELED: 'Cancelled', BLOCKED: 'Blocked', UNKNOWN: 'Unknown' }
const CRON_TONE: Record<CronStatus['state'], SettingsTone> = { ok: 'green', late: 'amber', failing: 'red', never: 'grey', paused: 'grey' }
const CRON_LABEL: Record<CronStatus['state'], string> = { ok: 'Healthy', late: 'Late', failing: 'Failing', never: 'No runs yet', paused: 'Paused' }
const CHECK_TONE = { passing: 'green', failing: 'red', pending: 'amber', none: 'grey' } as const
const CHECK_LABEL = { passing: 'Checks pass', failing: 'Checks fail', pending: 'Checks running', none: 'No checks' } as const

/** Shown in a card when a provider is not set up or failed. */
function Unavailable({ result }: { result: StackResult<unknown> }) {
  if (result.status === 'ok') return null
  return <p className="text-sm text-[color:var(--text-2)]">{result.message}</p>
}

function resultPill(result: StackResult<unknown>, okPill: ReactNode): ReactNode {
  if (result.status === 'off') return <SettingsPill tone="grey">Not connected</SettingsPill>
  if (result.status === 'error') return <SettingsPill tone="red">Unreachable</SettingsPill>
  return okPill
}

function Tile({ label, value, tone, href }: { label: string; value: string; tone: SettingsTone; href: string }) {
  return (
    <a href={href} className="os-card block px-4 py-3 no-underline transition hover:border-[var(--accent)]">
      <p className="os-label">{label}</p>
      <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-[color:var(--text)]">
        <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${tone === 'green' ? 'bg-emerald-500' : tone === 'amber' ? 'bg-amber-500' : tone === 'red' ? 'bg-red-500' : 'bg-slate-400'}`} />
        {value}
      </p>
    </a>
  )
}

type ErrorRow = { id: string; source: string; route: string | null; message: string; occurrences: number; last_seen_at: string }
type ActionRow = { id: string; created_at: string; action: string; target: string | null; ok: boolean; message: string | null }
type RunRow = CronRunRow & { runs?: number; failures?: number; last_duration_ms?: number | null }

const ACTION_LABEL: Record<string, string> = {
  redeploy: 'Redeploy',
  rollback: 'Roll back',
  promote: 'Promote',
  pause_cron: 'Pause job',
  resume_cron: 'Resume job',
  run_cron: 'Run job',
  add_service: 'Add service',
  update_service: 'Edit service',
  delete_service: 'Remove service',
}

export default async function BuildPage() {
  const { supabase } = await requireOwnerPage()

  const [vercel, supa, github, resend, errorsRes, runsRes, servicesRes, actionsRes] = await Promise.all([
    readVercel(),
    readSupabase(),
    readGithub(),
    readResend(),
    supabase.from('app_errors').select('id, source, route, message, occurrences, last_seen_at').is('resolved_at', null).order('last_seen_at', { ascending: false }).limit(5),
    supabase.from('cron_runs').select('*'),
    supabase.from('stack_services').select('*').order('sort_order').order('name'),
    supabase.from('build_actions').select('id, created_at, action, target, ok, message').order('created_at', { ascending: false }).limit(8),
  ])

  const sqlMissing = !!servicesRes.error
  const runs = (runsRes.data ?? []) as RunRow[]
  const runByJob = new Map(runs.map((r) => [r.job, r]))
  const crons = evaluateCrons(cronExpectations(vercelConfig.crons), runs, new Date(), null)
  const cronIssues = crons.filter((c) => c.state === 'failing' || c.state === 'late').length
  const pausedCount = crons.filter((c) => c.state === 'paused').length
  const errors = (errorsRes.data ?? []) as ErrorRow[]
  const services = (servicesRes.data ?? []) as StackService[]
  const totals = costTotals(services, fxRates(process.env))
  const actions = (actionsRes.data ?? []) as ActionRow[]
  const env = envChecklist(process.env)
  const missingRequired = env.flatMap((g) => g.items).filter((i) => i.required && !i.set)

  // Headline tiles
  const prodTile =
    vercel.status !== 'ok'
      ? { value: vercel.status === 'off' ? 'Not connected' : 'Unreachable', tone: 'grey' as SettingsTone }
      : vercel.data.rolledBack
        ? { value: 'Rolled back', tone: 'amber' as SettingsTone }
        : vercel.data.rows[0]?.state === 'ERROR'
          ? { value: 'Last build failed', tone: 'red' as SettingsTone }
          : vercel.data.rows[0] && vercel.data.rows[0].state !== 'READY'
            ? { value: 'Building', tone: 'amber' as SettingsTone }
            : { value: `Live ${ago(vercel.data.live?.createdAt)}`, tone: 'green' as SettingsTone }
  const dbTile =
    supa.status !== 'ok'
      ? { value: supa.status === 'off' ? 'Not connected' : 'Unreachable', tone: 'grey' as SettingsTone }
      : supa.data.services?.some((s) => !s.healthy)
        ? { value: 'Service down', tone: 'red' as SettingsTone }
        : supa.data.advisors?.errors
          ? { value: `${supa.data.advisors.errors} advisor error${supa.data.advisors.errors === 1 ? '' : 's'}`, tone: 'amber' as SettingsTone }
          : { value: 'Healthy', tone: 'green' as SettingsTone }
  const ciTile =
    github.status !== 'ok'
      ? { value: github.status === 'off' ? 'Not connected' : 'Unreachable', tone: 'grey' as SettingsTone }
      : github.data.actionsLocked
        ? { value: 'Actions locked', tone: 'red' as SettingsTone }
        : { value: `${github.data.pulls.length} open PR${github.data.pulls.length === 1 ? '' : 's'}`, tone: github.data.pulls.some((p) => p.checks === 'failing') ? ('amber' as SettingsTone) : ('green' as SettingsTone) }

  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7)

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader
        eyebrow="System"
        title="Build"
        description={`The stack Trailhead OS runs on, and the controls for it.${commit ? ` This page is served by commit ${commit}.` : ''}`}
        actions={
          <Link href="/settings/health" className="btn btn-secondary btn-sm">
            System health
          </Link>
        }
      />

      {sqlMissing ? (
        <SettingsCard title="One SQL step to finish setup" status={<SettingsPill tone="amber">SQL needed</SettingsPill>}>
          <p className="text-sm text-[color:var(--text-2)]">
            Run <code>supabase/migrations/20261212100000_build_controls.sql</code> in the Supabase SQL editor. It turns on cron pausing, the running-costs list and the action log.
          </p>
        </SettingsCard>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Production" href="#deploys" {...prodTile} />
        <Tile label="Errors (open)" href="#errors" value={errors.length ? `${errors.length} open` : 'None'} tone={errors.length ? 'red' : 'green'} />
        <Tile label="Scheduled jobs" href="#crons" value={cronIssues ? `${cronIssues} need attention` : pausedCount ? `${pausedCount} paused` : 'All running'} tone={cronIssues ? 'amber' : pausedCount ? 'grey' : 'green'} />
        <Tile label="Database" href="#database" {...dbTile} />
        <Tile label="Code and CI" href="#github" {...ciTile} />
        <Tile label="Running costs" href="#costs" value={totals.priced ? `${formatMoney(totals.gbpMonthly, 'GBP')} / month` : 'Not priced'} tone="grey" />
      </div>

      {vercel.status === 'ok' && vercel.data.rolledBack && vercel.data.newestReady ? (
        <section className="os-card flex flex-wrap items-center justify-between gap-3 border-amber-400 px-5 py-4">
          <div className="min-w-0 text-sm">
            <p className="font-semibold">Production is rolled back</p>
            <p className="text-[color:var(--text-2)]">
              A newer build is ready ({vercel.data.newestReady.message}). Vercel holds new pushes until you promote one.
            </p>
          </div>
          <DeployControl
            kind="promote"
            label="Promote latest"
            primary
            deploymentId={vercel.data.newestReady.id}
            summary={vercel.data.newestReady.message}
            action={promoteAction}
          />
        </section>
      ) : null}

      <SettingsCard
        id="deploys"
        title="Deploys"
        description="Production builds on Vercel, newest first. Redeploy rebuilds the live commit; roll back switches the site to an older build instantly."
        status={resultPill(vercel, <SettingsPill tone="green">Vercel</SettingsPill>)}
        actions={
          <a className="btn btn-secondary btn-sm" href="https://vercel.com/trailhead-holdings/trailhead-os/deployments" target="_blank" rel="noreferrer">
            Open Vercel
          </a>
        }
        flush={vercel.status === 'ok'}
      >
        {vercel.status === 'ok' ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Build</th>
                  <th>Status</th>
                  <th className="hidden sm:table-cell">When</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {vercel.data.rows.map((d) => (
                  <tr key={d.id}>
                    <td className="min-w-[200px] text-sm sm:min-w-[280px]">
                      <span className="font-semibold">{d.message}</span>
                      <span className="os-mono block text-xs text-[color:var(--text-3)]">
                        {d.sha ? d.sha.slice(0, 7) : d.id.slice(4, 12)}
                        {d.branch ? ` · ${d.branch}` : ''}
                        {d.inspectorUrl ? (
                          <>
                            {' · '}
                            <a href={d.inspectorUrl} target="_blank" rel="noreferrer">
                              logs
                            </a>
                          </>
                        ) : null}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      <SettingsPill tone={DEPLOY_TONE[d.state]}>{DEPLOY_LABEL[d.state]}</SettingsPill>
                      {d.live ? (
                        <span className="ml-2">
                          <SettingsPill tone="green">Live</SettingsPill>
                        </span>
                      ) : null}
                    </td>
                    <td className="td-num hidden whitespace-nowrap sm:table-cell">{when(d.createdAt)}</td>
                    <td className="text-right">
                      {d.actions.includes('redeploy') ? <DeployControl kind="redeploy" deploymentId={d.id} summary={d.message} action={redeployAction} /> : null}
                      {d.actions.includes('rollback') ? <DeployControl kind="rollback" deploymentId={d.id} summary={d.message} action={rollbackAction} /> : null}
                      {d.actions.includes('promote') ? <DeployControl kind="promote" deploymentId={d.id} summary={d.message} action={promoteAction} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {vercel.data.previews ? <p className="px-6 py-3 text-xs text-[color:var(--text-3)]">{vercel.data.previews} preview build{vercel.data.previews === 1 ? '' : 's'} not shown.</p> : null}
          </div>
        ) : (
          <Unavailable result={vercel} />
        )}
      </SettingsCard>

      <SettingsCard
        id="errors"
        title={`Runtime errors (${errors.length} open)`}
        description="Caught by the error monitor and emailed to you. Resolve them on System health."
        actions={
          <Link href="/settings/health" className="btn btn-secondary btn-sm">
            Manage
          </Link>
        }
        flush={errors.length > 0}
      >
        {errors.length ? (
          <ul className="divide-y divide-[var(--border)] text-sm">
            {errors.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-2.5 sm:px-6">
                <span className="min-w-0 flex-1">
                  <span className="status-badge no-dot status-grey mr-2">{e.source}</span>
                  <span className="font-semibold">{e.route ?? ''}</span> {e.message}
                </span>
                <span className="whitespace-nowrap text-xs text-[color:var(--text-3)]">
                  {e.occurrences}x, last {ago(e.last_seen_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[color:var(--text-2)]">No open errors.</p>
        )}
      </SettingsCard>

      <SettingsCard
        id="crons"
        title="Scheduled jobs"
        description="Every Vercel cron, live from its heartbeat. Pause stops a job without a redeploy; Run now fires it straight away."
        status={pausedCount ? <SettingsPill tone="grey">{pausedCount} paused</SettingsPill> : undefined}
        flush
      >
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Job</th>
                <th className="hidden sm:table-cell">Schedule</th>
                <th>Status</th>
                <th className="hidden md:table-cell">Last success</th>
                <th className="hidden md:table-cell">Runs</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {crons.map((c) => {
                const run = runByJob.get(c.job)
                return (
                  <tr key={c.job}>
                    <td className="text-sm font-semibold">{c.job}</td>
                    <td className="os-mono hidden text-xs sm:table-cell">{c.schedule}</td>
                    <td className="min-w-[140px]">
                      <SettingsPill tone={CRON_TONE[c.state]}>{CRON_LABEL[c.state]}</SettingsPill>
                      {c.state === 'failing' && c.lastError ? <span className="block text-xs text-[color:var(--text-3)]">{c.lastError.slice(0, 120)}</span> : null}
                    </td>
                    <td className="td-num hidden whitespace-nowrap md:table-cell">{ago(c.lastOkAt)}</td>
                    <td className="td-num hidden whitespace-nowrap md:table-cell">
                      {run?.runs ?? 0}
                      {run?.failures ? <span className="text-xs text-[color:var(--text-3)]"> ({run.failures} failed)</span> : null}
                    </td>
                    <td className="text-right">
                      {sqlMissing ? null : <CronControls job={c.job} paused={c.state === 'paused'} setPaused={setCronPausedAction} runNow={runCronAction} />}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </SettingsCard>

      <div className="grid gap-5 lg:grid-cols-2">
        <SettingsCard
          id="database"
          title="Database"
          description="Supabase service health and advisor findings for the Trailhead OS project."
          status={resultPill(supa, supa.status === 'ok' && supa.data.projectStatus ? <SettingsPill tone={supa.data.projectStatus === 'ACTIVE_HEALTHY' ? 'green' : 'amber'}>{supa.data.projectStatus === 'ACTIVE_HEALTHY' ? 'Active' : supa.data.projectStatus}</SettingsPill> : null)}
          actions={
            <a className="btn btn-secondary btn-sm" href="https://supabase.com/dashboard/project/kmeyrtasfffubdwceaop/advisors/security" target="_blank" rel="noreferrer">
              Open Supabase
            </a>
          }
        >
          {supa.status === 'ok' ? (
            <div className="space-y-4 text-sm">
              {supa.data.services ? (
                <div className="flex flex-wrap gap-2">
                  {supa.data.services.map((s) => (
                    <span key={s.name} title={s.status}>
                      <SettingsPill tone={s.healthy ? 'green' : 'red'}>{s.name}</SettingsPill>
                    </span>
                  ))}
                </div>
              ) : null}
              {supa.data.advisors ? (
                <div>
                  <p className="font-semibold">
                    Advisors: {supa.data.advisors.errors} error{supa.data.advisors.errors === 1 ? '' : 's'}, {supa.data.advisors.warnings} warning{supa.data.advisors.warnings === 1 ? '' : 's'}
                  </p>
                  {supa.data.advisors.top.length ? (
                    <ul className="mt-2 space-y-2">
                      {supa.data.advisors.top.map((a, i) => (
                        <li key={i} className="flex gap-2">
                          <span className={`status-badge no-dot shrink-0 ${a.level === 'ERROR' ? 'status-red' : 'status-amber'}`}>{a.kind === 'security' ? 'Security' : 'Speed'}</span>
                          <span className="min-w-0">
                            {a.remediation ? (
                              <a href={a.remediation} target="_blank" rel="noreferrer" className="font-semibold">
                                {a.title}
                              </a>
                            ) : (
                              <span className="font-semibold">{a.title}</span>
                            )}
                            <span className="block text-xs text-[color:var(--text-3)]">{a.detail}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[color:var(--text-2)]">Nothing flagged.</p>
                  )}
                </div>
              ) : null}
              {supa.data.notes.map((n) => (
                <p key={n} className="text-xs text-[color:var(--text-3)]">
                  {n}
                </p>
              ))}
            </div>
          ) : (
            <Unavailable result={supa} />
          )}
        </SettingsCard>

        <SettingsCard
          id="github"
          title="Code and CI"
          description={github.status === 'ok' ? `Open pull requests on ${github.data.repo} and recent GitHub Actions runs.` : 'Open pull requests and recent GitHub Actions runs.'}
          status={resultPill(github, github.status === 'ok' && github.data.actionsLocked ? <SettingsPill tone="red">Actions locked</SettingsPill> : <SettingsPill tone="green">GitHub</SettingsPill>)}
        >
          {github.status === 'ok' ? (
            <div className="space-y-4 text-sm">
              {github.data.actionsLocked ? (
                <p className="text-[color:var(--text-2)]">
                  The last Actions runs failed within seconds, which is what a billing lock looks like. Clear it at{' '}
                  <a href="https://github.com/settings/billing" target="_blank" rel="noreferrer">
                    github.com/settings/billing
                  </a>
                  . Until then, tests run locally before each merge.
                </p>
              ) : null}
              {github.data.pulls.length ? (
                <ul className="space-y-2">
                  {github.data.pulls.map((p) => (
                    <li key={p.number} className="flex items-start justify-between gap-2">
                      <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0">
                        <span className="font-semibold">#{p.number}</span> {p.title}
                        {p.draft ? <span className="text-xs text-[color:var(--text-3)]"> (draft)</span> : null}
                      </a>
                      <SettingsPill tone={CHECK_TONE[p.checks]}>{CHECK_LABEL[p.checks]}</SettingsPill>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[color:var(--text-2)]">No open pull requests.</p>
              )}
              {github.data.runs.length ? (
                <div>
                  <p className="os-label">Recent runs</p>
                  <ul className="mt-1 space-y-1 text-xs">
                    {github.data.runs.map((r, i) => (
                      <li key={i} className="flex justify-between gap-2">
                        <a href={r.url} target="_blank" rel="noreferrer">
                          {r.name} {r.branch ? `on ${r.branch}` : ''}
                        </a>
                        <span className="text-[color:var(--text-3)]">
                          {r.conclusion ?? r.status}, {ago(r.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <Unavailable result={github} />
          )}
        </SettingsCard>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <SettingsCard
          id="email"
          title="Email sending"
          description="Resend domains. A domain that is not verified means invoices and alerts land in spam or bounce."
          status={resultPill(resend, resend.status === 'ok' ? <SettingsPill tone={resend.data.every((d) => d.status === 'verified') ? 'green' : 'amber'}>{resend.data.every((d) => d.status === 'verified') ? 'Verified' : 'Check domains'}</SettingsPill> : null)}
        >
          {resend.status === 'ok' ? (
            <ul className="space-y-1 text-sm">
              {resend.data.map((d) => (
                <li key={d.name} className="flex justify-between gap-2">
                  <span className="font-semibold">{d.name}</span>
                  <SettingsPill tone={d.status === 'verified' ? 'green' : d.status === 'pending' ? 'amber' : 'red'}>{d.status}</SettingsPill>
                </li>
              ))}
            </ul>
          ) : (
            <Unavailable result={resend} />
          )}
        </SettingsCard>

        <SettingsCard
          id="config"
          title="Configuration"
          description="Which environment variables are set in this deployment. Values are never shown."
          status={missingRequired.length ? <SettingsPill tone="red">{missingRequired.length} required missing</SettingsPill> : <SettingsPill tone="green">Required set</SettingsPill>}
          actions={
            <a className="btn btn-secondary btn-sm" href="https://vercel.com/trailhead-holdings/trailhead-os/settings/environment-variables" target="_blank" rel="noreferrer">
              Edit in Vercel
            </a>
          }
        >
          <div className="space-y-3 text-sm">
            {env.map((g) => (
              <div key={g.group}>
                <p className="os-label">{g.group}</p>
                <ul className="mt-1 space-y-1">
                  {g.items.map((i) => (
                    <li key={i.name} className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="os-mono text-xs">{i.name}</span>
                        <span className="block text-xs text-[color:var(--text-3)]">{i.purpose}</span>
                      </span>
                      <SettingsPill tone={i.set ? 'green' : i.required ? 'red' : 'grey'}>{i.set ? 'Set' : i.required ? 'Missing' : 'Not set'}</SettingsPill>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="text-xs text-[color:var(--text-3)]">A change in Vercel takes effect after a redeploy.</p>
          </div>
        </SettingsCard>
      </div>

      <SettingsCard
        id="costs"
        title="Running costs"
        description={
          totals.priced
            ? `${formatMoney(totals.gbpMonthly, 'GBP')} a month, ${formatMoney(totals.gbpYearly, 'GBP')} a year, across ${totals.priced} priced service${totals.priced === 1 ? '' : 's'}${totals.unpriced ? ` (${totals.unpriced} not priced yet)` : ''}. Dollars and euros are converted at a fixed rate for the total only.`
            : 'What each service the OS runs on costs a month. Fill in the prices from each billing page.'
        }
        flush={!sqlMissing}
      >
        {sqlMissing ? (
          <p className="text-sm text-[color:var(--text-2)]">Shown once the build controls SQL has run.</p>
        ) : (
          <CostRegister services={services} save={saveServiceAction} remove={deleteServiceAction} />
        )}
      </SettingsCard>

      {actions.length ? (
        <SettingsCard id="log" title="Recent controls" description="Every button pressed on this page." flush>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {actions.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline gap-2 px-5 py-2 sm:px-6">
                <span className="text-xs text-[color:var(--text-3)]">{when(a.created_at)}</span>
                <SettingsPill tone={a.ok ? 'green' : 'red'}>{ACTION_LABEL[a.action] ?? a.action}</SettingsPill>
                <span className="min-w-0 flex-1">{a.message ?? a.target}</span>
              </li>
            ))}
          </ul>
        </SettingsCard>
      ) : null}
    </div>
  )
}
