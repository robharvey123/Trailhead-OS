import Link from 'next/link'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import ActionPreview from '@/components/agents/ActionPreview'
import { APPROVAL, RISK, RUN_STATUS, duration, gbp, londonDateTime, prettyJson } from '@/lib/agents/format'
import { agentsPageContext } from '@/lib/agents/page'
import { getAgent, getRun, listActions } from '@/lib/agents/service'
import { CoworkApiError } from '@/lib/cowork-api'

export const metadata = { title: 'Agent run' }
export const dynamic = 'force-dynamic'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="field-label">{label}</div>
      <div className="field-value break-words">{children}</div>
    </div>
  )
}

export default async function AgentRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { db } = await agentsPageContext()
  const { id } = await params
  const run = await getRun(db, id).catch((e) => {
    if (e instanceof CoworkApiError && e.status === 404) notFound()
    throw e
  })
  const [agent, actions] = await Promise.all([getAgent(db, run.agent_id), listActions(db, { runId: run.id, oldestFirst: true, limit: 200 })])
  const deciderIds = Array.from(new Set(actions.map((a) => a.decided_by).filter((v): v is string => !!v)))
  const { data: deciders } = deciderIds.length
    ? await db.from('profiles').select('id, display_name').in('id', deciderIds)
    : { data: [] as Array<{ id: string; display_name: string | null }> }
  const deciderName = new Map(((deciders ?? []) as Array<{ id: string; display_name: string | null }>).map((p) => [p.id, p.display_name ?? 'Approver']))
  const status = RUN_STATUS[run.status]

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/agents/runs', label: 'Runs' }}
        eyebrow={<Link href={`/agents/${agent.slug}`} className="no-underline">{agent.name}</Link>}
        title={`Run, ${londonDateTime(run.started_at)}`}
        tabs={<AgentsTabs active={null} />}
      />

      <section className="os-card grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <Field label="Status"><span className={`status-badge ${status.tone}`}>{status.label}</span></Field>
        <Field label="Trigger">{run.trigger}</Field>
        <Field label="Started">{londonDateTime(run.started_at)}</Field>
        <Field label="Duration">{duration(run.started_at, run.finished_at) || 'Still running'}</Field>
        <Field label="Items">{run.items_processed}</Field>
        <Field label="Model">{run.model ?? '-'}</Field>
        <Field label="Tokens in / out">{run.tokens_in.toLocaleString('en-GB')} / {run.tokens_out.toLocaleString('en-GB')}</Field>
        <Field label="Reported cost">{gbp(run.cost_gbp)}</Field>
        {run.engagement_id ? (
          <Field label="Engagement"><Link href={`/engagements/${run.engagement_id}`}>Open engagement</Link></Field>
        ) : null}
      </section>

      {typeof run.metadata?.request_id === 'string' ? (
        <section className="os-card space-y-1 p-4">
          <h2 className="os-label">Started from a queued request</h2>
          {typeof run.metadata.request_note === 'string' && run.metadata.request_note ? (
            <p className="whitespace-pre-wrap break-words text-sm text-[var(--text)]">{run.metadata.request_note}</p>
          ) : (
            <p className="text-sm text-[var(--text-3)]">No focus note was given.</p>
          )}
        </section>
      ) : null}

      {run.summary ? (
        <section className="space-y-2">
          <h2 className="os-label">Summary</h2>
          <div className="os-card whitespace-pre-wrap break-words p-4 text-sm text-[var(--text)]">{run.summary}</div>
        </section>
      ) : null}

      {run.error ? (
        <section className="space-y-2">
          <h2 className="os-label">Error</h2>
          <pre className="whitespace-pre-wrap break-words rounded-card border border-[var(--red-strong)] bg-[var(--red-dim)] p-4 text-xs text-[var(--red-strong)]">{run.error}</pre>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="os-label">Actions ({actions.length})</h2>
        {actions.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">This run proposed no actions.</p>
        ) : (
          <ul className="space-y-3">
            {actions.map((a) => (
              <li key={a.id} className="os-card space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`status-badge ${RISK[a.risk].tone}`}>{RISK[a.risk].label}</span>
                  <span className={`status-badge ${APPROVAL[a.approval_status].tone}`}>{APPROVAL[a.approval_status].label}</span>
                  <span className="text-xs text-[var(--text-3)]">{a.action_type}</span>
                </div>
                <h3 className="break-words text-base font-semibold text-[var(--text)]">{a.title}</h3>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-3)]">
                  <span>Proposed {londonDateTime(a.created_at)}</span>
                  {a.decided_at ? <span>Decided {londonDateTime(a.decided_at)} by {a.decided_by ? deciderName.get(a.decided_by) ?? 'Approver' : 'Approver'}</span> : null}
                  {a.executed_at ? <span>Executed {londonDateTime(a.executed_at)}</span> : null}
                </div>
                {a.decision_note ? <p className="whitespace-pre-wrap break-words text-sm text-[var(--text-2)]">Note: {a.decision_note}</p> : null}
                <ActionPreview actionType={a.action_type} payload={a.edited_payload ?? a.payload} />
                {a.edited_payload ? <p className="text-xs text-[var(--text-3)]">Showing the approver&apos;s edited version. The agent&apos;s original is kept unchanged.</p> : null}
                {a.execution_result !== null && a.execution_result !== undefined ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-[var(--text-3)]">Execution result</summary>
                    <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-card bg-[var(--surface-2)] p-3 text-xs">{prettyJson(a.execution_result)}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="os-label">Metadata</h2>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-card border border-[var(--border)] bg-[var(--surface-2)] p-4 text-xs text-[var(--text-2)]">{prettyJson(run.metadata)}</pre>
      </section>
    </div>
  )
}
