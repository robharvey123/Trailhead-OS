import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import { CoworkApiError, isUuid } from '@/lib/cowork-api'
import { resolveRisk } from '@/lib/agents/risk-policy'
import {
  MAX_PAYLOAD_BYTES,
  initialApprovalStatus,
  jsonBytes,
  permissionRank,
  rag,
  stripSecrets,
} from '@/lib/agents/rules'
import type {
  CreateAgentInput,
  DefineMetricInput,
  FinishRunInput,
  MarkExecutedInput,
  ProposeActionInput,
  RecordMetricInput,
  StartRunInput,
  UpdateAgentInput,
} from '@/lib/agents/schemas'
import type {
  Agent,
  AgentAction,
  AgentMetric,
  AgentOverview,
  AgentRun,
  AgentStatus,
  AgentWithOverview,
  ApprovalStatus,
  BriefingBlock,
  Department,
  AgentProduct,
  RunStatus,
  Scorecard,
  ScorecardAgent,
} from '@/lib/agents/types'
import {
  addWeeks,
  currentMonthStart,
  currentWeekStart,
  isIsoDate,
  londonMidnightUtc,
  mondayOf,
} from '@/lib/agents/week'

/**
 * Agent control plane business logic. One set of functions behind the Cowork
 * REST routes, the MCP tools and the /agents UI.
 *
 * `db` is whichever Supabase client the caller is entitled to: the service-role
 * client inside /api/cowork/* and /api/mcp, the signed-in user's session client
 * in server actions and pages. The database enforces the rules too (RLS and the
 * guard triggers), so a mistake here fails closed.
 *
 * Payloads are untrusted and may hold prospect details: never log them and
 * never put them in an error message.
 */

export type Db = SupabaseClient

const AGENT_COLUMNS =
  'id, slug, name, department, product, workstream, description, owner_label, schedule, permission_level, status, created_at, updated_at'
const RUN_COLUMNS =
  'id, agent_id, trigger, status, started_at, finished_at, summary, items_processed, model, tokens_in, tokens_out, cost_gbp, engagement_id, idempotency_key, error, metadata, created_at'
const ACTION_COLUMNS =
  'id, run_id, agent_id, action_type, risk, title, target_table, target_id, payload, edited_payload, dedupe_key, approval_status, decided_by, decided_at, decision_note, executed_at, execution_result, created_at, expires_at'

const UNIQUE_VIOLATION = '23505'
const RAISED = 'P0001'

/** Turn a database error into an API error without echoing anything sent. */
function dbError(error: PostgrestError, fallback: string): CoworkApiError {
  if (error.code === RAISED) {
    // Our own guard triggers: the message is ours and safe to show.
    return new CoworkApiError(error.message.replace(/^[a-z_]+: /, ''), 409)
  }
  if (error.code === '42501') return new CoworkApiError('Not allowed', 403)
  if (error.code === '23514') return new CoworkApiError(`${fallback}: a value is out of range`, 400)
  if (error.code === '23503') return new CoworkApiError(`${fallback}: a linked record does not exist`, 400)
  return new CoworkApiError(fallback, 500)
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function normaliseRun(row: Record<string, unknown>): AgentRun {
  return {
    ...(row as unknown as AgentRun),
    items_processed: num(row.items_processed),
    tokens_in: num(row.tokens_in),
    tokens_out: num(row.tokens_out),
    cost_gbp: num(row.cost_gbp),
  }
}

function normaliseOverview(row: Record<string, unknown>): AgentOverview {
  return {
    ...(row as unknown as AgentOverview),
    runs_7d: num(row.runs_7d),
    failed_7d: num(row.failed_7d),
    cost_gbp_7d: num(row.cost_gbp_7d),
    pending_approvals: num(row.pending_approvals),
  }
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

export type AgentFilters = { status?: AgentStatus; department?: Department; product?: AgentProduct }

export async function listAgents(db: Db, filters: AgentFilters = {}): Promise<AgentWithOverview[]> {
  let query = db.from('agents').select(AGENT_COLUMNS).order('department').order('name')
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.department) query = query.eq('department', filters.department)
  if (filters.product) query = query.eq('product', filters.product)
  const [agentsRes, overviewRes] = await Promise.all([query, db.from('agent_overview').select('*')])
  if (agentsRes.error) throw dbError(agentsRes.error, 'Failed to load agents')
  if (overviewRes.error) throw dbError(overviewRes.error, 'Failed to load agent overview')
  const overview = new Map(
    (overviewRes.data ?? []).map((row) => {
      const o = normaliseOverview(row as Record<string, unknown>)
      return [o.agent_id, o]
    })
  )
  return ((agentsRes.data ?? []) as Agent[]).map((agent) => {
    const o = overview.get(agent.id)
    return {
      ...agent,
      last_run_at: o?.last_run_at ?? null,
      runs_7d: o?.runs_7d ?? 0,
      failed_7d: o?.failed_7d ?? 0,
      cost_gbp_7d: o?.cost_gbp_7d ?? 0,
      pending_approvals: o?.pending_approvals ?? 0,
    }
  })
}

/** `ref` is a slug or a uuid. 404 when neither matches. */
export async function getAgent(db: Db, ref: string): Promise<Agent> {
  const column = isUuid(ref) ? 'id' : 'slug'
  const { data, error } = await db.from('agents').select(AGENT_COLUMNS).eq(column, ref).maybeSingle()
  if (error) throw dbError(error, 'Failed to load agent')
  if (!data) throw new CoworkApiError(`Agent not found: ${ref.slice(0, 64)}`, 404)
  return data as Agent
}

export async function createAgent(db: Db, input: CreateAgentInput): Promise<{ existing: boolean; agent: Agent }> {
  const { data: clash, error: clashError } = await db.from('agents').select(AGENT_COLUMNS).eq('slug', input.slug).maybeSingle()
  if (clashError) throw dbError(clashError, 'Failed to check agent')
  if (clash) return { existing: true, agent: clash as Agent }

  const { data, error } = await db
    .from('agents')
    .insert({
      slug: input.slug,
      name: input.name,
      department: input.department,
      product: input.product ?? null,
      workstream: input.workstream ?? null,
      description: input.description ?? null,
      owner_label: input.owner_label ?? 'Rob',
      schedule: input.schedule ?? null,
      permission_level: input.permission_level ?? 'draft',
    })
    .select(AGENT_COLUMNS)
    .single()
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { existing: true, agent: await getAgent(db, input.slug) }
    throw dbError(error, 'Failed to create agent')
  }
  return { existing: false, agent: data as Agent }
}

/**
 * `actor: 'api'` is the Cowork API and MCP: may lower the permission level and
 * pause or retire, never raise or reactivate (a 403 naming the rule).
 * `actor: 'human'` is a signed-in session: RLS and the agents_guard trigger
 * decide (members may pause, admins anything).
 */
export async function updateAgent(
  db: Db,
  ref: string,
  input: UpdateAgentInput,
  actor: 'api' | 'human'
): Promise<Agent> {
  const agent = await getAgent(db, ref)
  const patch: Record<string, unknown> = {}
  if (input.name !== undefined) patch.name = input.name
  if (input.description !== undefined) patch.description = input.description
  if (input.schedule !== undefined) patch.schedule = input.schedule
  if (input.status !== undefined && input.status !== agent.status) {
    if (actor === 'api' && input.status === 'active') {
      throw new CoworkApiError('Only a person can resume an agent. Resume it in Trailhead OS under Agents.', 403)
    }
    patch.status = input.status
  }
  if (input.permission_level !== undefined && input.permission_level !== agent.permission_level) {
    if (actor === 'api' && permissionRank(input.permission_level) > permissionRank(agent.permission_level)) {
      throw new CoworkApiError('The API can only lower an agent\'s permission level. Raise it in Trailhead OS under Agents.', 403)
    }
    patch.permission_level = input.permission_level
  }
  if (Object.keys(patch).length === 0) return agent

  const { data, error } = await db.from('agents').update(patch).eq('id', agent.id).select(AGENT_COLUMNS).maybeSingle()
  if (error) throw dbError(error, 'Failed to update agent')
  if (!data) throw new CoworkApiError('Not allowed to change this agent', 403)
  return data as Agent
}

export async function listApprovers(db: Db, agentId: string): Promise<string[]> {
  const { data, error } = await db.from('agent_approvers').select('user_id').eq('agent_id', agentId)
  if (error) throw dbError(error, 'Failed to load approvers')
  return (data ?? []).map((r) => (r as { user_id: string }).user_id)
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export async function getRun(db: Db, id: string): Promise<AgentRun> {
  if (!isUuid(id)) throw new CoworkApiError('Run not found', 404)
  const { data, error } = await db.from('agent_runs').select(RUN_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw dbError(error, 'Failed to load run')
  if (!data) throw new CoworkApiError('Run not found', 404)
  return normaliseRun(data as Record<string, unknown>)
}

/** 409 agent_paused when the agent is not active; 409 with the existing row on a repeated idempotency_key. */
export async function startRun(db: Db, ref: string, input: StartRunInput): Promise<{ existing: boolean; run: AgentRun }> {
  const agent = await getAgent(db, ref)
  if (agent.status !== 'active') {
    throw new CoworkApiError('agent_paused', 409, { message: `${agent.name} is ${agent.status}. A person must resume it in Trailhead OS.` })
  }
  const key = input.idempotency_key ?? null
  if (key) {
    const { data: prior, error } = await db
      .from('agent_runs')
      .select(RUN_COLUMNS)
      .eq('agent_id', agent.id)
      .eq('idempotency_key', key)
      .maybeSingle()
    if (error) throw dbError(error, 'Failed to check run')
    if (prior) return { existing: true, run: normaliseRun(prior as Record<string, unknown>) }
  }
  const { data, error } = await db
    .from('agent_runs')
    .insert({
      agent_id: agent.id,
      trigger: input.trigger ?? 'manual',
      summary: input.summary ?? null,
      engagement_id: input.engagement_id ?? null,
      idempotency_key: key,
      metadata: stripSecrets(input.metadata ?? {}),
    })
    .select(RUN_COLUMNS)
    .single()
  if (error) {
    if (error.code === UNIQUE_VIOLATION && key) {
      const { data: prior } = await db.from('agent_runs').select(RUN_COLUMNS).eq('agent_id', agent.id).eq('idempotency_key', key).maybeSingle()
      if (prior) return { existing: true, run: normaliseRun(prior as Record<string, unknown>) }
    }
    throw dbError(error, 'Failed to start run')
  }
  return { existing: false, run: normaliseRun(data as Record<string, unknown>) }
}

/**
 * Finish a run. Terminal runs (succeeded, failed, cancelled) are final: 409.
 * A needs_approval run may move on, and to succeeded only once none of its
 * actions are still pending.
 */
export async function finishRun(db: Db, id: string, input: FinishRunInput): Promise<AgentRun> {
  const run = await getRun(db, id)
  if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled') {
    throw new CoworkApiError(`Run already finished (${run.status})`, 409)
  }
  if (run.status === 'needs_approval' && input.status === 'succeeded') {
    const { count, error } = await db
      .from('agent_actions')
      .select('id', { count: 'exact', head: true })
      .eq('run_id', run.id)
      .eq('approval_status', 'pending')
    if (error) throw dbError(error, 'Failed to check actions')
    if ((count ?? 0) > 0) {
      throw new CoworkApiError(`Run still has ${count} pending action(s). Finish it once they are decided.`, 409)
    }
  }
  const patch: Record<string, unknown> = { status: input.status, finished_at: new Date().toISOString() }
  if (input.summary !== undefined) patch.summary = input.summary
  if (input.items_processed !== undefined) patch.items_processed = input.items_processed
  if (input.model !== undefined) patch.model = input.model
  if (input.tokens_in !== undefined) patch.tokens_in = input.tokens_in
  if (input.tokens_out !== undefined) patch.tokens_out = input.tokens_out
  if (input.cost_gbp !== undefined) patch.cost_gbp = input.cost_gbp
  if (input.error !== undefined) patch.error = input.error
  if (input.metadata !== undefined) patch.metadata = stripSecrets(input.metadata)

  const { data, error } = await db
    .from('agent_runs')
    .update(patch)
    .eq('id', run.id)
    .eq('status', run.status) // lose a race rather than overwrite a newer status
    .select(RUN_COLUMNS)
    .maybeSingle()
  if (error) throw dbError(error, 'Failed to finish run')
  if (!data) throw new CoworkApiError('Run changed while finishing it. Read it again.', 409)
  return normaliseRun(data as Record<string, unknown>)
}

export type RunFilters = {
  agentId?: string
  status?: RunStatus
  from?: string // YYYY-MM-DD, London
  to?: string // YYYY-MM-DD, London, inclusive
  /** started_at of the last row on the previous page. */
  cursor?: string
  limit?: number
}

export async function listRuns(db: Db, filters: RunFilters = {}): Promise<{ runs: AgentRun[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200)
  let query = db.from('agent_runs').select(RUN_COLUMNS).order('started_at', { ascending: false }).order('id').limit(limit + 1)
  if (filters.agentId) query = query.eq('agent_id', filters.agentId)
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.from && isIsoDate(filters.from)) query = query.gte('started_at', londonMidnightUtc(filters.from))
  if (filters.to && isIsoDate(filters.to)) {
    const next = new Date(`${filters.to}T00:00:00Z`)
    next.setUTCDate(next.getUTCDate() + 1)
    query = query.lt('started_at', londonMidnightUtc(next.toISOString().slice(0, 10)))
  }
  if (filters.cursor && !Number.isNaN(new Date(filters.cursor).getTime())) query = query.lt('started_at', filters.cursor)
  const { data, error } = await query
  if (error) throw dbError(error, 'Failed to load runs')
  const rows = (data ?? []).map((r) => normaliseRun(r as Record<string, unknown>))
  const page = rows.slice(0, limit)
  return { runs: page, nextCursor: rows.length > limit ? page[page.length - 1].started_at : null }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export async function getAction(db: Db, id: string): Promise<AgentAction> {
  if (!isUuid(id)) throw new CoworkApiError('Action not found', 404)
  const { data, error } = await db.from('agent_actions').select(ACTION_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw dbError(error, 'Failed to load action')
  if (!data) throw new CoworkApiError('Action not found', 404)
  return data as AgentAction
}

/**
 * Propose an action on a run. 403 for read_only agents, 409 if the agent is not
 * active or the run is finished, 409 plus the existing row on a repeated
 * dedupe_key, 413 over 64KB. Risk comes from the policy map (callers may only
 * raise it). Credential-looking keys are stripped from the payload.
 */
export async function proposeAction(
  db: Db,
  runId: string,
  input: ProposeActionInput
): Promise<{ existing: boolean; action: AgentAction }> {
  const run = await getRun(db, runId)
  const agent = await getAgent(db, run.agent_id)
  if (agent.permission_level === 'read_only') {
    throw new CoworkApiError(`${agent.name} is read only and cannot propose actions`, 403)
  }
  if (agent.status !== 'active') {
    throw new CoworkApiError('agent_paused', 409, { message: `${agent.name} is ${agent.status}.` })
  }
  if (run.status !== 'running' && run.status !== 'needs_approval') {
    throw new CoworkApiError(`Run already finished (${run.status}). Start a new run.`, 409)
  }

  const payload = stripSecrets(input.payload)
  if (jsonBytes(payload) > MAX_PAYLOAD_BYTES) {
    throw new CoworkApiError('Payload is over 64KB', 413)
  }

  const dedupeKey = input.dedupe_key ?? null
  if (dedupeKey) {
    const { data: prior, error } = await db
      .from('agent_actions')
      .select(ACTION_COLUMNS)
      .eq('agent_id', agent.id)
      .eq('dedupe_key', dedupeKey)
      .maybeSingle()
    if (error) throw dbError(error, 'Failed to check action')
    if (prior) return { existing: true, action: prior as AgentAction }
  }

  const risk = resolveRisk(input.action_type, input.risk)
  const approvalStatus = initialApprovalStatus(agent.permission_level, risk)
  const { data, error } = await db
    .from('agent_actions')
    .insert({
      run_id: run.id,
      agent_id: agent.id,
      action_type: input.action_type,
      risk,
      title: input.title,
      target_table: input.target_table ?? null,
      target_id: input.target_id ?? null,
      payload,
      dedupe_key: dedupeKey,
      approval_status: approvalStatus,
    })
    .select(ACTION_COLUMNS)
    .single()
  if (error) {
    if (error.code === UNIQUE_VIOLATION && dedupeKey) {
      const { data: prior } = await db.from('agent_actions').select(ACTION_COLUMNS).eq('agent_id', agent.id).eq('dedupe_key', dedupeKey).maybeSingle()
      if (prior) return { existing: true, action: prior as AgentAction }
    }
    throw dbError(error, 'Failed to propose action')
  }

  if (approvalStatus === 'pending' && run.status === 'running') {
    // Best effort: the action stands even if this loses a race with finishRun.
    await db.from('agent_runs').update({ status: 'needs_approval' }).eq('id', run.id).eq('status', 'running')
  }
  return { existing: false, action: data as AgentAction }
}

export type ActionFilters = {
  status?: ApprovalStatus
  /** agent slug or uuid */
  agent?: string
  runId?: string
  risk?: AgentAction['risk']
  /** approved or auto_approved and not yet executed */
  unexecuted?: boolean
  limit?: number
  /** oldest first (the approvals queue) instead of newest first */
  oldestFirst?: boolean
}

export async function listActions(db: Db, filters: ActionFilters = {}): Promise<AgentAction[]> {
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200)
  let query = db
    .from('agent_actions')
    .select(ACTION_COLUMNS)
    .order('created_at', { ascending: !!filters.oldestFirst })
    .limit(limit)
  if (filters.agent) {
    const agent = await getAgent(db, filters.agent)
    query = query.eq('agent_id', agent.id)
  }
  if (filters.runId) query = query.eq('run_id', filters.runId)
  if (filters.unexecuted) {
    query = query.in('approval_status', ['approved', 'auto_approved']).is('executed_at', null)
  } else if (filters.status) {
    query = query.eq('approval_status', filters.status)
  }
  if (filters.risk) query = query.eq('risk', filters.risk)
  const { data, error } = await query
  if (error) throw dbError(error, 'Failed to load actions')
  return (data ?? []) as AgentAction[]
}

/** The agent reports it carried out an approved action. 409 unless approved or auto_approved. */
export async function markExecuted(db: Db, id: string, input: MarkExecutedInput): Promise<AgentAction> {
  const action = await getAction(db, id)
  if (action.approval_status !== 'approved' && action.approval_status !== 'auto_approved') {
    throw new CoworkApiError(`Action is ${action.approval_status}, not approved. Do not execute it.`, 409)
  }
  if (action.executed_at) throw new CoworkApiError('Action already marked executed', 409, { action })
  const result = input.execution_result === undefined ? null : stripSecrets(input.execution_result)
  if (result !== null && jsonBytes(result) > MAX_PAYLOAD_BYTES) throw new CoworkApiError('execution_result is over 64KB', 413)
  const { data, error } = await db
    .from('agent_actions')
    .update({ executed_at: input.executed_at ?? new Date().toISOString(), execution_result: result })
    .eq('id', action.id)
    .is('executed_at', null)
    .select(ACTION_COLUMNS)
    .maybeSingle()
  if (error) throw dbError(error, 'Failed to mark action executed')
  if (!data) throw new CoworkApiError('Action already marked executed', 409)
  return data as AgentAction
}

export type Decision = 'approve' | 'reject'

/**
 * UI ONLY. A signed-in approver decides a pending action. `userDb` must be the
 * session client: decided_by comes from auth.getUser(), never from input, and
 * RLS plus the guard trigger refuse anyone else. Money actions are decided one
 * at a time (the bulk path in the server actions never sends them here).
 */
export async function decideAction(
  userDb: Db,
  id: string,
  input: { decision: Decision; note?: string | null; editedPayload?: unknown }
): Promise<AgentAction> {
  const { data: auth } = await userDb.auth.getUser()
  const userId = auth.user?.id
  if (!userId) throw new CoworkApiError('Please sign in again', 401)

  const action = await getAction(userDb, id)
  if (action.approval_status !== 'pending') {
    throw new CoworkApiError(`Already ${action.approval_status.replace('_', ' ')}`, 409)
  }
  if (new Date(action.expires_at).getTime() < Date.now()) {
    throw new CoworkApiError('This action has expired', 409)
  }
  const { data: approver, error: approverError } = await userDb
    .from('agent_approvers')
    .select('user_id')
    .eq('agent_id', action.agent_id)
    .eq('user_id', userId)
    .maybeSingle()
  if (approverError) throw dbError(approverError, 'Failed to check approver')
  if (!approver) throw new CoworkApiError('You are not an approver for this agent', 403)

  const note = input.note?.trim() ? input.note.trim().slice(0, 2000) : null
  const patch: Record<string, unknown> = {
    approval_status: input.decision === 'approve' ? 'approved' : 'rejected',
    decided_by: userId,
    decision_note: note,
  }
  if (input.decision === 'approve' && input.editedPayload !== undefined && input.editedPayload !== null) {
    const edited = stripSecrets(input.editedPayload)
    if (jsonBytes(edited) > MAX_PAYLOAD_BYTES) throw new CoworkApiError('Edited payload is over 64KB', 413)
    patch.edited_payload = edited
  }
  const { data, error } = await userDb
    .from('agent_actions')
    .update(patch)
    .eq('id', action.id)
    .eq('approval_status', 'pending')
    .select(ACTION_COLUMNS)
    .maybeSingle()
  if (error) throw dbError(error, 'Failed to record decision')
  if (!data) throw new CoworkApiError('Not recorded: it was decided elsewhere or you cannot approve it', 409)
  return data as AgentAction
}

/** Cron: pending actions past expires_at become expired. Service role only. */
export async function expirePendingActions(db: Db): Promise<number> {
  const { data, error } = await db
    .from('agent_actions')
    .update({ approval_status: 'expired' })
    .eq('approval_status', 'pending')
    .lt('expires_at', new Date().toISOString())
    .select('id')
  if (error) throw dbError(error, 'Failed to expire actions')
  return (data ?? []).length
}

// ---------------------------------------------------------------------------
// Metrics and scorecard
// ---------------------------------------------------------------------------

/** Create or update a metric definition (upsert on agent + key). */
export async function defineMetric(db: Db, ref: string, input: DefineMetricInput): Promise<AgentMetric> {
  const agent = await getAgent(db, ref)
  const row: Record<string, unknown> = { agent_id: agent.id, key: input.key, label: input.label }
  if (input.unit !== undefined) row.unit = input.unit
  if (input.higher_is_better !== undefined) row.higher_is_better = input.higher_is_better
  if (input.target !== undefined) row.target = input.target
  const { data, error } = await db
    .from('agent_metrics')
    .upsert(row, { onConflict: 'agent_id,key' })
    .select('id, agent_id, key, label, unit, higher_is_better, target')
    .single()
  if (error) throw dbError(error, 'Failed to save metric')
  return { ...(data as AgentMetric), target: data.target === null ? null : num(data.target) }
}

/** Record a weekly value. Any date snaps to the Monday of its week. Upserts. */
export async function recordMetricValue(db: Db, ref: string, key: string, input: RecordMetricInput) {
  if (!isIsoDate(input.week_start)) throw new CoworkApiError('week_start must be a real date (YYYY-MM-DD)', 400)
  const agent = await getAgent(db, ref)
  const { data: metric, error: metricError } = await db
    .from('agent_metrics')
    .select('id')
    .eq('agent_id', agent.id)
    .eq('key', key)
    .maybeSingle()
  if (metricError) throw dbError(metricError, 'Failed to load metric')
  if (!metric) throw new CoworkApiError(`No metric "${key.slice(0, 64)}" on ${agent.slug}. Define it first.`, 404)
  const weekStart = mondayOf(input.week_start)
  const { data, error } = await db
    .from('agent_metric_values')
    .upsert(
      { metric_id: metric.id, week_start: weekStart, value: input.value, note: input.note ?? null, recorded_at: new Date().toISOString() },
      { onConflict: 'metric_id,week_start' }
    )
    .select('id, metric_id, week_start, value, note, recorded_at')
    .single()
  if (error) throw dbError(error, 'Failed to record metric value')
  return { ...data, value: num(data.value), agent: agent.slug, key }
}

const SCORECARD_WEEKS = 8

export async function getScorecard(db: Db, week?: string | null, options: { agentId?: string } = {}): Promise<Scorecard> {
  if (week && !isIsoDate(week)) throw new CoworkApiError('week must be YYYY-MM-DD', 400)
  const weekStart = week ? mondayOf(week) : currentWeekStart()
  const previous = addWeeks(weekStart, -1)
  const firstWeek = addWeeks(weekStart, -(SCORECARD_WEEKS - 1))

  let agentsQuery = db.from('agents').select(AGENT_COLUMNS).neq('status', 'retired').order('department').order('name')
  if (options.agentId) agentsQuery = agentsQuery.eq('id', options.agentId)
  const [agentsRes, metricsRes, valuesRes, runsRes] = await Promise.all([
    agentsQuery,
    db.from('agent_metrics').select('id, agent_id, key, label, unit, higher_is_better, target').order('key'),
    db.from('agent_metric_values').select('metric_id, week_start, value').gte('week_start', firstWeek).lte('week_start', weekStart),
    db.from('agent_weekly_runs').select('agent_id, week_start, runs, failed, items_processed, cost_gbp').eq('week_start', weekStart),
  ])
  for (const res of [agentsRes, metricsRes, valuesRes, runsRes]) {
    if (res.error) throw dbError(res.error, 'Failed to load scorecard')
  }

  const values = new Map<string, number>()
  for (const v of (valuesRes.data ?? []) as Array<{ metric_id: string; week_start: string; value: unknown }>) {
    values.set(`${v.metric_id}|${v.week_start}`, num(v.value))
  }
  const runs = new Map<string, { runs: number; failed: number; items_processed: number; cost_gbp: number }>()
  for (const r of (runsRes.data ?? []) as Array<Record<string, unknown>>) {
    runs.set(String(r.agent_id), {
      runs: num(r.runs),
      failed: num(r.failed),
      items_processed: num(r.items_processed),
      cost_gbp: num(r.cost_gbp),
    })
  }
  const metricsByAgent = new Map<string, AgentMetric[]>()
  for (const m of (metricsRes.data ?? []) as AgentMetric[]) {
    const list = metricsByAgent.get(m.agent_id) ?? []
    list.push({ ...m, target: m.target === null ? null : num(m.target) })
    metricsByAgent.set(m.agent_id, list)
  }

  const weeks = Array.from({ length: SCORECARD_WEEKS }, (_, i) => addWeeks(firstWeek, i))
  const agents: ScorecardAgent[] = ((agentsRes.data ?? []) as Agent[]).map((agent) => {
    const r = runs.get(agent.id) ?? { runs: 0, failed: 0, items_processed: 0, cost_gbp: 0 }
    return {
      agent_id: agent.id,
      slug: agent.slug,
      name: agent.name,
      department: agent.department,
      product: agent.product,
      status: agent.status,
      ...r,
      metrics: (metricsByAgent.get(agent.id) ?? []).map((m) => {
        const value = values.get(`${m.id}|${weekStart}`) ?? null
        const prev = values.get(`${m.id}|${previous}`) ?? null
        return {
          key: m.key,
          label: m.label,
          unit: m.unit,
          higher_is_better: m.higher_is_better,
          target: m.target,
          value,
          previous: prev,
          delta: value !== null && prev !== null ? value - prev : null,
          rag: rag(value, m.target, m.higher_is_better),
          history: weeks.map((w) => ({ week_start: w, value: values.get(`${m.id}|${w}`) ?? null })),
        }
      }),
    }
  })
  return { week_start: weekStart, previous_week_start: previous, agents }
}

// ---------------------------------------------------------------------------
// Briefing
// ---------------------------------------------------------------------------

export async function getBriefingBlock(db: Db): Promise<BriefingBlock> {
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const monthStart = londonMidnightUtc(currentMonthStart())
  const [pendingRes, oldestRes, failedRes, costRes, pausedRes] = await Promise.all([
    db.from('agent_actions').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
    db.from('agent_actions').select('created_at').eq('approval_status', 'pending').order('created_at').limit(1),
    db.from('agent_runs').select('id', { count: 'exact', head: true }).eq('status', 'failed').gte('started_at', dayAgo),
    db.from('agent_runs').select('cost_gbp').gte('started_at', monthStart),
    db.from('agents').select('slug').eq('status', 'paused').order('slug'),
  ])
  for (const res of [pendingRes, oldestRes, failedRes, costRes, pausedRes]) {
    if (res.error) throw dbError(res.error, 'Failed to load agent briefing')
  }
  const oldest = (oldestRes.data?.[0] as { created_at: string } | undefined)?.created_at
  const cost = ((costRes.data ?? []) as Array<{ cost_gbp: unknown }>).reduce((sum, r) => sum + num(r.cost_gbp), 0)
  return {
    pending_approvals: pendingRes.count ?? 0,
    oldest_pending_hours: oldest ? Math.round(((Date.now() - new Date(oldest).getTime()) / 3600000) * 10) / 10 : null,
    failed_runs_24h: failedRes.count ?? 0,
    cost_gbp_month_to_date: Math.round(cost * 100) / 100,
    paused_agents: ((pausedRes.data ?? []) as Array<{ slug: string }>).map((r) => r.slug),
  }
}

/** Reported cost and tokens for one agent over the last `days` days. */
export async function agentCostSince(db: Db, agentId: string, days: number): Promise<{ cost_gbp: number; tokens: number }> {
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const { data, error } = await db.from('agent_runs').select('cost_gbp, tokens_in, tokens_out').eq('agent_id', agentId).gte('started_at', since)
  if (error) throw dbError(error, 'Failed to load agent cost')
  const rows = (data ?? []) as Array<{ cost_gbp: unknown; tokens_in: unknown; tokens_out: unknown }>
  return {
    cost_gbp: Math.round(rows.reduce((s, r) => s + num(r.cost_gbp), 0) * 10000) / 10000,
    tokens: rows.reduce((s, r) => s + num(r.tokens_in) + num(r.tokens_out), 0),
  }
}
