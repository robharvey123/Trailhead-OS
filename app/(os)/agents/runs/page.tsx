import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import NotReady from '@/components/agents/NotReady'
import { RUN_STATUS, duration, gbp, londonDateTime } from '@/lib/agents/format'
import { agentsPageContext } from '@/lib/agents/page'
import { listAgents, listRuns } from '@/lib/agents/service'
import { RUN_STATUSES, type RunStatus } from '@/lib/agents/types'
import { isIsoDate } from '@/lib/agents/week'

export const metadata = { title: 'Agent runs' }
export const dynamic = 'force-dynamic'

type Search = Promise<{ agent?: string; status?: string; from?: string; to?: string; cursor?: string }>

/** Every agent run, newest first, with filters and cursor paging. */
export default async function AgentRunsPage({ searchParams }: { searchParams: Search }) {
  const { db } = await agentsPageContext()
  const sp = await searchParams
  const agents = await listAgents(db).catch(() => null)
  if (!agents) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Agents" title="Runs" tabs={<AgentsTabs active="/agents/runs" />} />
        <NotReady />
      </div>
    )
  }
  const agent = agents.find((a) => a.slug === sp.agent)
  const status = (RUN_STATUSES as readonly string[]).includes(sp.status ?? '') ? (sp.status as RunStatus) : undefined
  const from = sp.from && isIsoDate(sp.from) ? sp.from : undefined
  const to = sp.to && isIsoDate(sp.to) ? sp.to : undefined
  const { runs, nextCursor } = await listRuns(db, { agentId: agent?.id, status, from, to, cursor: sp.cursor, limit: 50 })
  const names = new Map(agents.map((a) => [a.id, a.name]))
  const pending = agents.reduce((s, a) => s + a.pending_approvals, 0)

  const nextHref = nextCursor
    ? `/agents/runs?${new URLSearchParams({
        ...(agent ? { agent: agent.slug } : {}),
        ...(status ? { status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        cursor: nextCursor,
      }).toString()}`
    : null

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Agents" title="Runs" description="What each agent ran, how long it took, what it handled and what it reported spending." tabs={<AgentsTabs active="/agents/runs" pending={pending} />} />

      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="field-label">Agent</span>
          <select name="agent" defaultValue={agent?.slug ?? ''} className="filter-select mt-1 block">
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.slug}>{a.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Status</span>
          <select name="status" defaultValue={status ?? ''} className="filter-select mt-1 block">
            <option value="">Any status</option>
            {RUN_STATUSES.map((s) => (
              <option key={s} value={s}>{RUN_STATUS[s].label}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">From</span>
          <input type="date" name="from" defaultValue={from ?? ''} className="filter-select mt-1 block" />
        </label>
        <label className="block">
          <span className="field-label">To</span>
          <input type="date" name="to" defaultValue={to ?? ''} className="filter-select mt-1 block" />
        </label>
        <button type="submit" className="btn btn-secondary btn-sm">Filter</button>
        {sp.agent || sp.status || sp.from || sp.to || sp.cursor ? (
          <Link href="/agents/runs" className="btn btn-text btn-sm">Clear</Link>
        ) : null}
      </form>

      {runs.length === 0 ? (
        <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">No runs match.</div>
      ) : (
        <div className="os-card relative overflow-x-auto p-0">
          <table className="data-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Status</th>
                <th>Started</th>
                <th className="text-right!">Duration</th>
                <th className="text-right!">Items</th>
                <th className="text-right!">Reported cost</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="row-link">
                  <td className="td-name whitespace-nowrap">
                    <Link href={`/agents/runs/${r.id}`} className="text-[var(--text)] no-underline">{names.get(r.agent_id) ?? 'Agent'}</Link>
                    <div className="td-sub">{r.trigger}</div>
                  </td>
                  <td><span className={`status-badge whitespace-nowrap ${RUN_STATUS[r.status].tone}`}>{RUN_STATUS[r.status].label}</span></td>
                  <td className="whitespace-nowrap text-sm text-[var(--text-2)]">{londonDateTime(r.started_at)}</td>
                  <td className="td-num text-right">{duration(r.started_at, r.finished_at) || '-'}</td>
                  <td className="td-num text-right">{r.items_processed}</td>
                  <td className="td-num text-right">{gbp(r.cost_gbp)}</td>
                  <td className="max-w-[320px] truncate text-sm text-[var(--text-2)]" title={r.summary ?? undefined}>{r.summary ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {nextHref ? (
        <div className="flex justify-center">
          <Link href={nextHref} className="btn btn-secondary btn-sm">Older runs</Link>
        </div>
      ) : null}
    </div>
  )
}
