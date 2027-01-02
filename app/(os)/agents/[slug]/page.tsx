import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import AgentControls from '@/components/agents/AgentControls'
import ScorecardCard from '@/components/agents/ScorecardCard'
import RunControlCell from '@/components/agents/RunControlCell'
import {
  DEPARTMENT_LABEL,
  PERMISSION_LABEL,
  PRODUCT_LABEL,
  RUN_STATUS,
  STATUS_TONE,
  duration,
  gbp,
  londonDateTime,
} from '@/lib/agents/format'
import { agentsPageContext, runControlsContext } from '@/lib/agents/page'
import { splitRunRequests } from '@/lib/agents/run-controls'
import { agentCostSince, getAgent, getScorecard, listApprovers, listRunRequests, listRuns } from '@/lib/agents/service'
import type { AgentRunRequest, RunRequestStatus } from '@/lib/agents/types'
import { SEO_AGENT_SLUG } from '@/lib/growth/autopilot/agent'
import { CoworkApiError } from '@/lib/cowork-api'

export const metadata = { title: 'Agent' }
export const dynamic = 'force-dynamic'

const REQUEST_STATUS: Record<RunRequestStatus, { label: string; tone: string }> = {
  queued: { label: 'Queued', tone: 'status-accent' },
  claimed: { label: 'Picked up', tone: 'status-amber' },
  completed: { label: 'Completed', tone: 'status-green' },
  cancelled: { label: 'Cancelled', tone: 'status-grey' },
  expired: { label: 'Expired', tone: 'status-grey' },
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="field-label">{label}</div>
      <div className="field-value break-words">{children}</div>
    </div>
  )
}

export default async function AgentDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { db, isAdmin, profile } = await agentsPageContext()
  const { slug } = await params
  const agent = await getAgent(db, slug).catch((e) => {
    if (e instanceof CoworkApiError && e.status === 404) notFound()
    throw e
  })
  const [runsPage, scorecard, approverIds, costRes, pendingRes, controls, requests] = await Promise.all([
    listRuns(db, { agentId: agent.id, limit: 10 }),
    getScorecard(db, null, { agentId: agent.id }),
    listApprovers(db, agent.id),
    agentCostSince(db, agent.id, 30),
    db.from('agent_actions').select('id', { count: 'exact', head: true }).eq('agent_id', agent.id).eq('approval_status', 'pending'),
    runControlsContext(db, profile.id),
    listRunRequests(db, { agentId: agent.id, status: 'any', limit: 20 }).catch(() => [] as AgentRunRequest[]),
  ])
  const requesterIds = Array.from(new Set(requests.map((r) => r.requested_by).filter((v): v is string => !!v)))
  const { data: requesterProfiles } = requesterIds.length
    ? await db.from('profiles').select('id, display_name').in('id', requesterIds)
    : { data: [] as Array<{ id: string; display_name: string | null }> }
  const requesterName = new Map(((requesterProfiles ?? []) as Array<{ id: string; display_name: string | null }>).map((p) => [p.id, p.display_name ?? 'Approver']))
  const { live: liveQueued, expired: expiredQueued } = splitRunRequests(requests)
  const { data: approverProfiles } = approverIds.length
    ? await db.from('profiles').select('id, display_name').in('id', approverIds)
    : { data: [] as Array<{ id: string; display_name: string | null }> }
  const approverNames = ((approverProfiles ?? []) as Array<{ id: string; display_name: string | null }>).map((p) => p.display_name ?? 'Unnamed user')
  const cost30 = costRes.cost_gbp
  const tokens30 = costRes.tokens
  const card = scorecard.agents[0]
  const pending = pendingRes.count ?? 0

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/agents', label: 'Agents' }}
        eyebrow={DEPARTMENT_LABEL[agent.department]}
        title={agent.name}
        description={agent.description ?? undefined}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <RunControlCell agent={agent} queued={liveQueued} ctx={controls} />
            <AgentControls agentId={agent.id} status={agent.status} permissionLevel={agent.permission_level} isAdmin={isAdmin} showPermission />
          </div>
        }
        tabs={<AgentsTabs active={null} pending={pending} />}
      />

      {controls.allPaused ? (
        <div className="rounded-card border border-[var(--red-strong)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          All agents are paused. Resume them from <Link href="/agents">Agents</Link>.
        </div>
      ) : null}

      {agent.status === 'paused' ? (
        <div className="rounded-card border border-[var(--amber-strong)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[var(--amber-strong)]">
          Paused. This agent cannot start runs or propose actions{isAdmin ? ' until you resume it.' : ' until an admin resumes it.'}
        </div>
      ) : null}

      <section className="os-card grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <Field label="Status"><span className={`status-badge ${STATUS_TONE[agent.status]}`}>{agent.status}</span></Field>
        <Field label="Permission">{PERMISSION_LABEL[agent.permission_level]}</Field>
        <Field label="Product">{agent.product ? PRODUCT_LABEL[agent.product] ?? agent.product : '-'}</Field>
        <Field label="Workstream">{agent.workstream ?? '-'}</Field>
        <Field label="Schedule"><span className="font-mono text-xs">{agent.schedule ?? 'Not set'}</span></Field>
        <Field label="Approvers">{approverNames.length ? approverNames.join(', ') : 'None'}</Field>
        <Field label="Reported cost, 30 days">{gbp(cost30)}</Field>
        <Field label="Tokens, 30 days">{tokens30.toLocaleString('en-GB')}</Field>
        <Field label="Slug"><span className="font-mono text-xs">{agent.slug}</span></Field>
        <Field label="Pending approvals">
          {pending ? <Link href={`/agents/approvals?agent=${agent.slug}`}>{pending} waiting</Link> : '0'}
        </Field>
      </section>

      {agent.slug === SEO_AGENT_SLUG ? (
        <section className="os-card space-y-3 p-4">
          <p className="text-sm text-[var(--text-2)]">
            It looks for work every 10 minutes, and a run is listed here only when it did something. Pause stops it on every site. Anything already going live is still checked, and undone if it breaks.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/growth/fixes" className="btn btn-secondary btn-sm no-underline">Fixes and site switches</Link>
            <Link href="/growth/plan" className="btn btn-secondary btn-sm no-underline">Weekly plan</Link>
          </div>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="os-label">This week</h2>
        {card ? <ScorecardCard agent={card} showName={false} /> : <p className="text-sm text-[var(--text-3)]">Retired agents have no scorecard.</p>}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="os-label">Recent runs</h2>
          <Link href={`/agents/runs?agent=${agent.slug}`} className="text-xs">All runs</Link>
        </div>
        {runsPage.runs.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">No runs yet.</p>
        ) : (
          <div className="os-card relative overflow-x-auto p-0">
            <table className="data-table">
              <tbody>
                {runsPage.runs.map((r) => (
                  <tr key={r.id} className="row-link">
                    <td className="td-name whitespace-nowrap">
                      <Link href={`/agents/runs/${r.id}`} className="text-[var(--text)] no-underline">{londonDateTime(r.started_at)}</Link>
                      <div className="td-sub">{r.trigger}{r.finished_at ? ` · ${duration(r.started_at, r.finished_at)}` : ''}</div>
                    </td>
                    <td><span className={`status-badge whitespace-nowrap ${RUN_STATUS[r.status].tone}`}>{RUN_STATUS[r.status].label}</span></td>
                    <td className="td-num text-right">{r.items_processed} items</td>
                    <td className="td-num text-right">{gbp(r.cost_gbp)}</td>
                    <td className="max-w-[320px] truncate text-sm text-[var(--text-2)]">{r.summary ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="os-label">Run requests</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">No runs queued yet. Queue run asks the agent to run at its next scheduled check.</p>
        ) : (
          <div className="os-card relative overflow-x-auto p-0">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Requested</th>
                  <th>Status</th>
                  <th>By</th>
                  <th>Focus</th>
                  <th className="text-right!">Run</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => {
                  const status = expiredQueued.has(r.id) ? REQUEST_STATUS.expired : REQUEST_STATUS[r.status]
                  return (
                    <tr key={r.id}>
                      <td className="td-name whitespace-nowrap">{londonDateTime(r.requested_at)}</td>
                      <td><span className={`status-badge whitespace-nowrap ${status.tone}`}>{status.label}</span></td>
                      <td className="whitespace-nowrap text-sm text-[var(--text-2)]">
                        {r.requested_via === 'api' ? 'Claude (API)' : r.requested_by ? requesterName.get(r.requested_by) ?? 'Approver' : 'Approver'}
                      </td>
                      <td className="min-w-[200px] max-w-[360px] whitespace-pre-wrap break-words text-sm text-[var(--text-2)]">{r.note ?? ''}</td>
                      <td className="whitespace-nowrap text-right text-sm">
                        {r.claimed_run_id ? <Link href={`/agents/runs/${r.claimed_run_id}`}>Open run</Link> : ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs text-[var(--text-3)]">Cost is reported by the agent. Any holder of the Cowork API key can act as any agent in this version.</p>
    </div>
  )
}
