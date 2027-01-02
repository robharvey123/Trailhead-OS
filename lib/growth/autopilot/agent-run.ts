import { finishRun, getAgentStatus, recordMetricValue, startRunFromRequest } from '@/lib/agents/service'
import { currentWeekStart, londonDate, londonMidnightUtc } from '@/lib/agents/week'
import { CoworkApiError } from '@/lib/cowork-api'
import { createServiceClient } from '@/lib/supabase/service'
import { describePass, repeatKey, SEO_AGENT_SLUG, standingStill, type PassCounts } from './agent'

/** Ties automatic SEO to its agent: pause, Queue run, the run log and the scorecard. See docs/seo-autopilot.md. */

type Db = ReturnType<typeof createServiceClient>

export interface AgentGate {
  /** Null while the agent may work. */
  stopped: string | null
  requestId: string | null
  /** False if the agent has not been added to this database yet. */
  known: boolean
}

export async function readAgent(db: Db): Promise<AgentGate> {
  try {
    const s = await getAgentStatus(db, SEO_AGENT_SLUG)
    return { stopped: standingStill(s), requestId: s.queued_request?.id ?? null, known: true }
  } catch (err) {
    if (err instanceof CoworkApiError && err.status === 404) return { stopped: null, requestId: null, known: false }
    throw err
  }
}

/** Claims a run queued on the Agents page. */
export async function claimRequest(db: Db, requestId: string): Promise<string> {
  return (await startRunFromRequest(db, requestId)).id
}

const METRICS: Record<string, string> = { live: 'changes_live', undone: 'changes_undone', result_improved: 'pages_improved' }

async function recordWeek(db: Db, now: Date) {
  const week = currentWeekStart(now)
  const from = londonMidnightUtc(week)
  for (const [kind, key] of Object.entries(METRICS)) {
    const { count, error } = await db.from('seo_auto_events').select('id', { count: 'exact', head: true }).eq('kind', kind).gte('created_at', from)
    if (error) throw new Error(error.message)
    await recordMetricValue(db, SEO_AGENT_SLUG, key, { week_start: week, value: count ?? 0 })
  }
}

/** Writes the pass to the run log, if it did anything or was asked for. */
export async function recordPass(db: Db, startedAt: Date, out: PassCounts, runId: string | null): Promise<void> {
  const { data, error } = await db
    .from('seo_auto_events')
    .select('kind, detail, site:site_id(name)')
    .gte('created_at', startedAt.toISOString())
    .order('created_at')
    .limit(200)
  if (error) throw new Error(error.message)
  const events = ((data ?? []) as unknown as Array<{ kind: string; detail: string | null; site: { name: string } | null }>).map((e) => ({ kind: e.kind, detail: e.detail, site: e.site?.name ?? null }))
  const record = describePass(out, events, runId !== null)
  if (!record) return

  if (runId) {
    await finishRun(db, runId, { status: record.status, summary: record.summary, items_processed: record.items, ...(record.error ? { error: record.error } : {}) })
  } else {
    const { data: agent, error: agentErr } = await db.from('agents').select('id').eq('slug', SEO_AGENT_SLUG).single()
    if (agentErr) throw new Error(agentErr.message)
    const { error: runErr } = await db.from('agent_runs').insert({
      agent_id: agent.id,
      trigger: 'schedule',
      status: record.status,
      started_at: startedAt.toISOString(),
      finished_at: new Date().toISOString(),
      summary: record.summary,
      items_processed: record.items,
      error: record.error,
      idempotency_key: repeatKey(record, londonDate(startedAt)),
    })
    if (runErr && runErr.code !== '23505') throw new Error(runErr.message)
  }
  await recordWeek(db, startedAt)
}
