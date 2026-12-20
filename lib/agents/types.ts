import type { Risk } from '@/lib/agents/risk-policy'

/**
 * Agent control plane domain types. The repo has no generated Supabase types
 * file (clients are untyped), so the row shapes live here, mirroring
 * supabase/migrations/20261220190000_agent_control_plane.sql.
 */

export const DEPARTMENTS = ['prospecting', 'outreach', 'finance', 'build', 'research'] as const
export type Department = (typeof DEPARTMENTS)[number]

export const PRODUCTS = ['trailhead', 'engineer-os', 'mvp-cricket', 'mvp-golf', 'consulting'] as const
export type AgentProduct = (typeof PRODUCTS)[number]

export const PERMISSION_LEVELS = ['read_only', 'draft', 'auto_low_risk'] as const
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number]

export const AGENT_STATUSES = ['active', 'paused', 'retired'] as const
export type AgentStatus = (typeof AGENT_STATUSES)[number]

export const RUN_TRIGGERS = ['schedule', 'manual', 'webhook', 'chat'] as const
export type RunTrigger = (typeof RUN_TRIGGERS)[number]

export const RUN_STATUSES = ['running', 'succeeded', 'failed', 'needs_approval', 'cancelled'] as const
export type RunStatus = (typeof RUN_STATUSES)[number]
export const FINISH_STATUSES = ['succeeded', 'failed', 'needs_approval', 'cancelled'] as const
export type FinishStatus = (typeof FINISH_STATUSES)[number]

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'auto_approved', 'expired'] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]

export const METRIC_UNITS = ['count', 'percent', 'gbp', 'days', 'hours'] as const
export type MetricUnit = (typeof METRIC_UNITS)[number]

export type Rag = 'green' | 'amber' | 'red' | 'grey'

export type Agent = {
  id: string
  slug: string
  name: string
  department: Department
  product: AgentProduct | null
  workstream: string | null
  description: string | null
  owner_label: string
  schedule: string | null
  permission_level: PermissionLevel
  status: AgentStatus
  created_at: string
  updated_at: string
}

export type AgentOverview = {
  agent_id: string
  slug: string
  name: string
  department: Department
  product: AgentProduct | null
  status: AgentStatus
  permission_level: PermissionLevel
  last_run_at: string | null
  runs_7d: number
  failed_7d: number
  cost_gbp_7d: number
  pending_approvals: number
  queued_request_id: string | null
  queued_request_at: string | null
  queued_request_note: string | null
}

export type AgentWithOverview = Agent & {
  last_run_at: string | null
  runs_7d: number
  failed_7d: number
  cost_gbp_7d: number
  pending_approvals: number
  queued_request_id: string | null
  queued_request_at: string | null
  queued_request_note: string | null
}

export type AgentRun = {
  id: string
  agent_id: string
  trigger: RunTrigger
  status: RunStatus
  started_at: string
  finished_at: string | null
  summary: string | null
  items_processed: number
  model: string | null
  tokens_in: number
  tokens_out: number
  cost_gbp: number
  engagement_id: string | null
  idempotency_key: string | null
  error: string | null
  metadata: Record<string, unknown>
  created_at: string
}

export type AgentAction = {
  id: string
  run_id: string
  agent_id: string
  action_type: string
  risk: Risk
  title: string
  target_table: string | null
  target_id: string | null
  payload: unknown
  edited_payload: unknown
  dedupe_key: string | null
  approval_status: ApprovalStatus
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
  executed_at: string | null
  execution_result: unknown
  created_at: string
  expires_at: string
}

export type AgentMetric = {
  id: string
  agent_id: string
  key: string
  label: string
  unit: MetricUnit
  higher_is_better: boolean
  target: number | null
}

export type AgentMetricValue = {
  id: string
  metric_id: string
  week_start: string
  value: number
  note: string | null
  recorded_at: string
}

export type ScorecardMetric = {
  key: string
  label: string
  unit: MetricUnit
  higher_is_better: boolean
  target: number | null
  value: number | null
  previous: number | null
  delta: number | null
  rag: Rag
  /** Oldest first, 8 weeks ending at the scorecard week. null = no value that week. */
  history: Array<{ week_start: string; value: number | null }>
}

export type ScorecardAgent = {
  agent_id: string
  slug: string
  name: string
  department: Department
  product: AgentProduct | null
  status: AgentStatus
  metrics: ScorecardMetric[]
  runs: number
  failed: number
  items_processed: number
  cost_gbp: number
}

export type Scorecard = {
  week_start: string
  previous_week_start: string
  agents: ScorecardAgent[]
}

export type BriefingBlock = {
  pending_approvals: number
  oldest_pending_hours: number | null
  failed_runs_24h: number
  cost_gbp_month_to_date: number
  paused_agents: string[]
  all_paused: boolean
  queued_requests: number
  oldest_queued_request_hours: number | null
}

// ---------------------------------------------------------------------------
// Run controls: global pause and queued run requests
// (supabase/migrations/20261220210000_agent_run_controls.sql)
// ---------------------------------------------------------------------------

export const RUN_REQUEST_STATUSES = ['queued', 'claimed', 'completed', 'cancelled', 'expired'] as const
export type RunRequestStatus = (typeof RUN_REQUEST_STATUSES)[number]

export type ControlVia = 'ui' | 'api'

/** Error codes returned (HTTP 409) when an agent may not start work. */
export const RUNNABLE_BLOCKERS = ['agents_paused_globally', 'agent_paused', 'agent_retired'] as const
export type RunnableBlocker = (typeof RUNNABLE_BLOCKERS)[number]

export type AgentControls = {
  all_paused: boolean
  paused_at: string | null
  paused_via: ControlVia | null
  reason: string | null
}

/** The full row, for the UI banner (who paused, who resumed). */
export type AgentControlsRow = AgentControls & {
  paused_by: string | null
  resumed_at: string | null
  resumed_by: string | null
  updated_at: string
}

export type AgentRunRequest = {
  id: string
  agent_id: string
  requested_by: string | null
  requested_via: ControlVia
  note: string | null
  status: RunRequestStatus
  requested_at: string
  expires_at: string
  claimed_at: string | null
  claimed_run_id: string | null
  completed_at: string | null
  cancelled_at: string | null
  cancelled_by: string | null
}

export type QueuedRequestSummary = Pick<AgentRunRequest, 'id' | 'requested_at' | 'note' | 'expires_at'>

export type AgentStatusReport = {
  runnable: boolean
  reasons: RunnableBlocker[]
  all_paused: boolean
  agent_status: AgentStatus
  permission_level: PermissionLevel
  queued_request: QueuedRequestSummary | null
}
