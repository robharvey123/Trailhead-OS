import QueueRunButton from '@/components/agents/QueueRunButton'
import RunRequestBadge from '@/components/agents/RunRequestBadge'
import { queueDisabledReason, queuedBadge } from '@/lib/agents/run-controls'
import { SEO_AGENT_SLUG } from '@/lib/growth/autopilot/agent'
import type { Agent } from '@/lib/agents/types'

/** Server side: the "Queued" badge when a request waits, otherwise the Queue run button. */
export default function RunControlCell({
  agent,
  queued,
  ctx,
}: {
  agent: Pick<Agent, 'id' | 'slug' | 'name' | 'status' | 'schedule'>
  queued: { id: string; requested_at: string; note: string | null } | null
  ctx: { ready: boolean; allPaused: boolean; approverIds: Set<string> }
}) {
  if (queued) {
    const badge = queuedBadge(queued.requested_at)
    return (
      <RunRequestBadge
        requestId={queued.id}
        queuedLabel={badge.label}
        stale={badge.stale}
        note={queued.note}
        schedule={agent.schedule}
        canCancel={ctx.approverIds.has(agent.id)}
      />
    )
  }
  return <QueueRunButton agentId={agent.id} agentName={agent.name} schedule={agent.schedule} disabledReason={queueDisabledReason(agent, ctx)} takesNote={agent.slug !== SEO_AGENT_SLUG} />
}
