import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import AgentControls from '@/components/agents/AgentControls'
import NotReady from '@/components/agents/NotReady'
import PauseAllBar from '@/components/agents/PauseAllBar'
import RunControlCell from '@/components/agents/RunControlCell'
import { DEPARTMENT_LABEL, PERMISSION_LABEL, PRODUCT_LABEL, STATUS_TONE, gbp, relativeTime } from '@/lib/agents/format'
import { agentsPageContext, runControlsContext } from '@/lib/agents/page'
import { getBriefingBlock, listAgents } from '@/lib/agents/service'

export const metadata = { title: 'Agents' }
export const dynamic = 'force-dynamic'

function Tile({ label, value, tone, href }: { label: string; value: string; tone?: 'red' | 'amber'; href?: string }) {
  const body = (
    <>
      <div className="os-label">{label}</div>
      <div
        className={`mt-1 text-2xl font-semibold tabular-nums ${
          tone === 'red' ? 'text-[var(--red-strong)]' : tone === 'amber' ? 'text-[var(--amber-strong)]' : 'text-[var(--text)]'
        }`}
      >
        {value}
      </div>
    </>
  )
  return href ? (
    <Link href={href} className="os-card block p-4 no-underline hover:border-[var(--accent)]">
      {body}
    </Link>
  ) : (
    <div className="os-card p-4">{body}</div>
  )
}

/** Every agent working for Trailhead: status, last run, failures, reported cost and what is waiting on a person. */
export default async function AgentsPage() {
  const { db, isAdmin, profile } = await agentsPageContext()
  const [agents, brief, controls] = await Promise.all([
    listAgents(db).catch(() => null),
    getBriefingBlock(db).catch(() => null),
    runControlsContext(db, profile.id),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Work"
        title="Agents"
        count={agents?.length || undefined}
        description="Every AI agent working for Trailhead: what it ran, what it costs and what is waiting for a person to approve."
        tabs={<AgentsTabs active="/agents" pending={brief?.pending_approvals} />}
      />

      {!agents || !brief ? (
        <NotReady />
      ) : (
        <>
          {controls.ready ? (
            <PauseAllBar
              allPaused={controls.allPaused}
              pausedBy={controls.pausedBy}
              pausedAt={controls.pausedAt}
              reason={controls.reason}
              canControl={controls.canControl}
            />
          ) : null}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Pending approvals" value={String(brief.pending_approvals)} tone={brief.pending_approvals ? 'amber' : undefined} href="/agents/approvals" />
            <Tile label="Failed runs, 24h" value={String(brief.failed_runs_24h)} tone={brief.failed_runs_24h ? 'red' : undefined} href="/agents/runs?status=failed" />
            <Tile label="Reported spend, month" value={gbp(brief.cost_gbp_month_to_date)} />
            <Tile label="Paused agents" value={String(brief.paused_agents.length)} tone={brief.paused_agents.length ? 'amber' : undefined} />
          </div>

          {agents.some((a) => a.status === 'paused') ? (
            <div className="rounded-card border border-[var(--amber-strong)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[var(--amber-strong)]">
              Paused: {agents.filter((a) => a.status === 'paused').map((a) => a.name).join(', ')}. Paused agents cannot start runs or propose actions{isAdmin ? ' until you resume them' : ' until an admin resumes them'}.
            </div>
          ) : null}

          {agents.length === 0 ? (
            <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">No agents registered yet.</div>
          ) : (
            <div className="os-card relative overflow-x-auto p-0">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Status</th>
                    <th>Last run</th>
                    <th className="text-right!">Runs 7d</th>
                    <th className="text-right!">Failed 7d</th>
                    <th className="text-right!">Reported cost 7d</th>
                    <th className="text-right!">Pending</th>
                    <th className="text-right!">Run</th>
                    <th className="text-right!"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((a) => (
                    <tr key={a.id} className={a.status === 'paused' ? 'bg-[var(--amber-dim)]' : undefined}>
                      <td className="td-name min-w-[200px]">
                        <Link href={`/agents/${a.slug}`} className="text-[var(--text)] no-underline hover:text-[var(--accent-strong)]">
                          {a.name}
                        </Link>
                        <div className="td-sub flex flex-wrap items-center gap-1.5">
                          <span>{DEPARTMENT_LABEL[a.department]}</span>
                          {a.product ? <span className="status-badge no-dot status-accent">{PRODUCT_LABEL[a.product] ?? a.product}</span> : null}
                          <span>· {PERMISSION_LABEL[a.permission_level]}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`status-badge whitespace-nowrap ${STATUS_TONE[a.status]}`}>{a.status[0].toUpperCase() + a.status.slice(1)}</span>
                      </td>
                      <td className="whitespace-nowrap text-sm text-[var(--text-2)]">{relativeTime(a.last_run_at)}</td>
                      <td className="td-num text-right">{a.runs_7d}</td>
                      <td className={`td-num text-right ${a.failed_7d > 0 ? 'font-semibold text-[var(--red-strong)]!' : ''}`}>{a.failed_7d}</td>
                      <td className="td-num text-right">{gbp(a.cost_gbp_7d)}</td>
                      <td className="text-right">
                        {a.pending_approvals > 0 ? (
                          <Link href={`/agents/approvals?agent=${a.slug}`} className="status-badge no-dot status-amber no-underline">
                            {a.pending_approvals}
                          </Link>
                        ) : (
                          <span className="td-num">0</span>
                        )}
                      </td>
                      <td className="text-right">
                        <RunControlCell
                          agent={a}
                          queued={a.queued_request_id && a.queued_request_at ? { id: a.queued_request_id, requested_at: a.queued_request_at, note: a.queued_request_note } : null}
                          ctx={controls}
                        />
                      </td>
                      <td className="text-right">
                        <AgentControls agentId={a.id} status={a.status} permissionLevel={a.permission_level} isAdmin={isAdmin} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-[var(--text-3)]">Cost is what each agent reports for its own runs. It is informational, not a bill.</p>
        </>
      )}
    </div>
  )
}
