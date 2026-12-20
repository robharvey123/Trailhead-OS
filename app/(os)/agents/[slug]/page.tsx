import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import AgentControls from '@/components/agents/AgentControls'
import ScorecardCard from '@/components/agents/ScorecardCard'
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
import { agentsPageContext } from '@/lib/agents/page'
import { agentCostSince, getAgent, getScorecard, listApprovers, listRuns } from '@/lib/agents/service'
import { CoworkApiError } from '@/lib/cowork-api'

export const metadata = { title: 'Agent' }
export const dynamic = 'force-dynamic'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="field-label">{label}</div>
      <div className="field-value break-words">{children}</div>
    </div>
  )
}

export default async function AgentDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { db, isAdmin } = await agentsPageContext()
  const { slug } = await params
  const agent = await getAgent(db, slug).catch((e) => {
    if (e instanceof CoworkApiError && e.status === 404) notFound()
    throw e
  })
  const [runsPage, scorecard, approverIds, costRes, pendingRes] = await Promise.all([
    listRuns(db, { agentId: agent.id, limit: 10 }),
    getScorecard(db, null, { agentId: agent.id }),
    listApprovers(db, agent.id),
    agentCostSince(db, agent.id, 30),
    db.from('agent_actions').select('id', { count: 'exact', head: true }).eq('agent_id', agent.id).eq('approval_status', 'pending'),
  ])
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
        actions={<AgentControls agentId={agent.id} status={agent.status} permissionLevel={agent.permission_level} isAdmin={isAdmin} showPermission />}
        tabs={<AgentsTabs active={null} pending={pending} />}
      />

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
      <p className="text-xs text-[var(--text-3)]">Cost is reported by the agent. Any holder of the Cowork API key can act as any agent in this version.</p>
    </div>
  )
}
