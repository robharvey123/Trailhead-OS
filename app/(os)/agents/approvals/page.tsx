import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import ApprovalsClient, { type ApprovalItem } from '@/components/agents/ApprovalsClient'
import NotReady from '@/components/agents/NotReady'
import { RISK } from '@/lib/agents/format'
import { agentsPageContext } from '@/lib/agents/page'
import { isRisk, RISKS } from '@/lib/agents/risk-policy'
import { listActions, listAgents } from '@/lib/agents/service'

export const metadata = { title: 'Agent approvals' }
export const dynamic = 'force-dynamic'

type Search = Promise<{ agent?: string; risk?: string }>

/** Pending agent actions, oldest first. Approve, reject, or edit then approve. */
export default async function AgentApprovalsPage({ searchParams }: { searchParams: Search }) {
  const { db, profile } = await agentsPageContext()
  const sp = await searchParams
  const risk = isRisk(sp.risk) ? sp.risk : undefined

  const agents = await listAgents(db).catch(() => null)
  if (!agents) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Agents" title="Approvals" tabs={<AgentsTabs active="/agents/approvals" />} />
        <NotReady />
      </div>
    )
  }
  const agent = agents.find((a) => a.slug === sp.agent)
  const [actions, approverRes] = await Promise.all([
    listActions(db, { status: 'pending', agent: agent?.id, risk, oldestFirst: true, limit: 200 }),
    db.from('agent_approvers').select('agent_id').eq('user_id', profile.id),
  ])
  const mine = new Set(((approverRes.data ?? []) as Array<{ agent_id: string }>).map((r) => r.agent_id))
  const names = new Map(agents.map((a) => [a.id, a.name]))
  const items: ApprovalItem[] = actions.map((a) => ({
    id: a.id,
    run_id: a.run_id,
    agent_id: a.agent_id,
    action_type: a.action_type,
    risk: a.risk,
    title: a.title,
    payload: a.payload,
    created_at: a.created_at,
    expires_at: a.expires_at,
    agent_name: names.get(a.agent_id) ?? 'Agent',
    can_decide: mine.has(a.agent_id),
  }))
  const totalPending = agents.reduce((s, a) => s + a.pending_approvals, 0)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Agents"
        title="Approvals"
        count={items.length || undefined}
        description="Nothing outbound and nothing involving money happens until a person approves it here. Money is approved one at a time."
        tabs={<AgentsTabs active="/agents/approvals" pending={totalPending} />}
      />

      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="field-label">Agent</span>
          <select name="agent" defaultValue={agent?.slug ?? ''} className="filter-select mt-1 block">
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.slug}>
                {a.name}
                {a.pending_approvals ? ` (${a.pending_approvals})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Risk</span>
          <select name="risk" defaultValue={risk ?? ''} className="filter-select mt-1 block">
            <option value="">Any risk</option>
            {RISKS.map((r) => (
              <option key={r} value={r}>
                {RISK[r].label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-secondary btn-sm">
          Filter
        </button>
      </form>

      <ApprovalsClient initial={items} />
    </div>
  )
}
