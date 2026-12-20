import { relativeTime } from '@/lib/agents/format'
import type { Agent } from '@/lib/agents/types'

/** Pure helpers for the Queue run and Pause all UI. No database access. */

const TWO_HOURS = 2 * 3600 * 1000

/** Why Queue run is off for this agent, or null when it can be queued. */
export function queueDisabledReason(
  agent: Pick<Agent, 'id' | 'status'>,
  ctx: { ready: boolean; allPaused: boolean; approverIds: Set<string> }
): string | null {
  if (!ctx.ready) return 'Run the agent run controls SQL first'
  if (!ctx.approverIds.has(agent.id)) return "Only this agent's approvers can queue a run"
  if (agent.status === 'retired') return 'This agent is retired'
  if (ctx.allPaused) return 'All agents are paused'
  if (agent.status === 'paused') return 'This agent is paused'
  return null
}

/** Badge text for a queued request: label, and amber once it has waited over two hours. */
export function queuedBadge(requestedAt: string, now: number = Date.now()) {
  return { label: `Queued ${relativeTime(requestedAt, now).toLowerCase()}`, stale: now - new Date(requestedAt).getTime() > TWO_HOURS }
}

/** The live queued request (if any) and the ids of queued rows already past expiry. */
export function splitRunRequests<T extends { id: string; status: string; expires_at: string }>(requests: T[], now: number = Date.now()) {
  const expired = new Set(requests.filter((r) => r.status === 'queued' && new Date(r.expires_at).getTime() <= now).map((r) => r.id))
  const live = requests.find((r) => r.status === 'queued' && !expired.has(r.id)) ?? null
  return { live, expired }
}
