import { z } from 'zod'
import { RISKS } from '@/lib/agents/risk-policy'
import {
  agentRef,
  finishRunInput,
  listAgentsFilters,
  pauseAllInput,
  proposeActionInput,
  recordMetricInput,
  runRequestInput,
  startRunInput,
} from '@/lib/agents/schemas'
import {
  createRunRequest,
  finishRun,
  getAgentStatus,
  getScorecard,
  listActions,
  listAgents,
  listRunRequests,
  markExecuted,
  pauseAll,
  proposeAction,
  recordMetricValue,
  startRun,
  type Db,
} from '@/lib/agents/service'
import { CoworkApiError } from '@/lib/cowork-api'
import { supabaseService } from '@/lib/supabase/service'
import type { McpTool } from './tools'

/**
 * Agent control plane tools. Agents report runs, propose actions and record
 * scorecard metrics. Same service functions as /api/cowork/agent*.
 *
 * There is deliberately NO approve or reject tool: a person decides in the
 * Trailhead OS UI (/agents/approvals). Proceed with an action only when its
 * approval_status is approved or auto_approved, then report it with
 * agent_action_executed.
 *
 * Run controls: agents_pause_all stops every agent; there is deliberately no
 * resume tool and no cancel tool (a person does both in the UI). Call
 * agent_status at the start of a run and before each batch, and stop when
 * runnable is false.
 */

const db = supabaseService as unknown as Db

function tool<S extends z.ZodTypeAny, O>(config: { name: string; description: string; inputSchema: S; handler: (input: z.infer<S>) => Promise<O> }): McpTool {
  return {
    name: config.name,
    description: config.description,
    inputSchema: config.inputSchema,
    handler: async (input: unknown) => config.handler(config.inputSchema.parse(input)),
  }
}

/** A 409 duplicate comes back as data with existing: true, so the agent can carry on with the prior row. */
function dup<T extends object>(result: { existing: boolean } & T) {
  return result
}

const agentsList = tool({
  name: 'agents_list',
  description: 'List Trailhead agents with status, permission level, last run, runs/failures/reported cost over 7 days and pending approvals.',
  inputSchema: listAgentsFilters,
  handler: async (input) => ({ agents: await listAgents(db, input) }),
})

const agentRunStart = tool({
  name: 'agent_run_start',
  description:
    'Start a run for an agent (slug or uuid). Fails with agents_paused_globally, agent_paused or agent_retired when the agent may not run. ' +
    'A repeated idempotency_key returns the existing run with existing: true. Pass request_id (from agent_run_requests_pending) to claim a queued request: ' +
    "the run records the request's note in metadata.request_note, so treat that note as the focus of this run.",
  inputSchema: startRunInput.omit({ metadata: true }).extend({ agent: agentRef }).strict(),
  handler: async ({ agent, ...input }) => dup(await startRun(db, agent, input)),
})

const agentRunFinish = tool({
  name: 'agent_run_finish',
  description:
    'Finish a run: status succeeded, failed, needs_approval or cancelled, plus summary, items_processed, model, tokens and reported cost in GBP. Finished runs are final. The Chief of Staff also passes brief, which is shown on the command centre (/agents/command).',
  inputSchema: finishRunInput.omit({ metadata: true }).extend({ run_id: z.string().uuid() }).strict(),
  handler: async ({ run_id, ...input }) => finishRun(db, run_id, input),
})

const agentProposeAction = tool({
  name: 'agent_propose_action',
  description:
    `Propose an action on a run. Risk comes from the policy (unknown action types count as outbound; you may raise risk, never lower it). ` +
    `Read approval_status in the reply: auto_approved means go ahead; pending means wait for a person to approve it in Trailhead OS. ` +
    `Outbound (emails, messages, posts, quotes) and money (invoices, payments) always wait. Risk values: ${RISKS.join(', ')}.`,
  inputSchema: proposeActionInput.extend({ run_id: z.string().uuid() }).strict(),
  handler: async ({ run_id, ...input }) => dup(await proposeAction(db, run_id, input)),
})

const listFilter = z
  .object({ agent: agentRef.optional(), limit: z.number().int().min(1).max(200).optional() })
  .strict()

const agentPendingApprovals = tool({
  name: 'agent_pending_approvals',
  description: 'Actions waiting for a person to approve, oldest first. Optionally for one agent.',
  inputSchema: listFilter,
  handler: async ({ agent, limit }) => ({ actions: await listActions(db, { status: 'pending', agent, limit, oldestFirst: true }) }),
})

const agentApprovedUnexecuted = tool({
  name: 'agent_approved_unexecuted',
  description:
    'Approved or auto-approved actions not yet carried out, oldest first. Use edited_payload when a person edited it, otherwise payload. Report each with agent_action_executed.',
  inputSchema: listFilter,
  handler: async ({ agent, limit }) => ({ actions: await listActions(db, { unexecuted: true, agent, limit, oldestFirst: true }) }),
})

const agentActionExecuted = tool({
  name: 'agent_action_executed',
  description: 'Report that an approved action was carried out, with an optional execution_result. Refused unless the action is approved or auto_approved.',
  inputSchema: z.object({ action_id: z.string().uuid(), execution_result: z.unknown().optional() }).strict(),
  handler: async ({ action_id, execution_result }) => markExecuted(db, action_id, { execution_result }),
})

const agentMetricRecord = tool({
  name: 'agent_metric_record',
  description: "Record an agent's weekly scorecard value. week_start is any date in the week (snapped to Monday, Europe/London).",
  inputSchema: recordMetricInput.extend({ agent: agentRef, key: z.string().regex(/^[a-z0-9_]{1,64}$/) }).strict(),
  handler: async ({ agent, key, ...input }) => recordMetricValue(db, agent, key, input),
})

const agentScorecard = tool({
  name: 'agent_scorecard',
  description: 'Weekly agent scorecard: each metric with value, target, change on last week, RAG and 8 weeks of history, plus runs, failures, items and reported cost.',
  inputSchema: z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict(),
  handler: async ({ week }) => getScorecard(db, week),
})

const agentStatus = tool({
  name: 'agent_status',
  description:
    'Cheap check: may this agent work right now? Returns runnable, reasons (agents_paused_globally, agent_paused, agent_retired), all_paused, agent_status, permission_level and any queued_request. ' +
    'Call at the start of a run and before each batch. If runnable is false, finish the run as cancelled with a one-line summary and stop.',
  inputSchema: z.object({ agent: agentRef }).strict(),
  handler: async ({ agent }) => getAgentStatus(db, agent),
})

const agentRunRequestsPending = tool({
  name: 'agent_run_requests_pending',
  description:
    'Queued "please run now" requests that have not expired, oldest first. Optionally for one agent. Claim one with agent_run_start and its request_id.',
  inputSchema: z.object({ agent: agentRef.optional() }).strict(),
  handler: async ({ agent }) => ({ requests: await listRunRequests(db, { agent, status: 'queued' }) }),
})

const agentRunRequest = tool({
  name: 'agent_run_request',
  description:
    "Queue a run for an agent on Rob's behalf, with an optional note on what to focus on (500 characters). This does not start the agent: " +
    'its scheduled task picks the request up at its next check. One open request per agent: a second call returns the existing one with already_queued: true. ' +
    'Queueing while paused works but comes back with a warning.',
  inputSchema: runRequestInput.extend({ agent: agentRef }).strict(),
  handler: async ({ agent, note }) => {
    try {
      return { already_queued: false, ...(await createRunRequest(db, agent, { note, via: 'api' })) }
    } catch (error) {
      if (error instanceof CoworkApiError && error.message === 'request_already_queued') {
        return { already_queued: true, request: error.details?.request ?? null, warning: null }
      }
      throw error
    }
  },
})

const agentsPauseAll = tool({
  name: 'agents_pause_all',
  description:
    'Pause every agent: no new runs or proposed actions until a person resumes them in Trailhead OS. Runs in flight stop at their next check. ' +
    'Optional reason (500 characters). Idempotent. There is no resume tool.',
  inputSchema: pauseAllInput,
  handler: async ({ reason }) => pauseAll(db, { reason, via: 'api' }),
})

export const agentTools: McpTool[] = [
  agentsList,
  agentRunStart,
  agentRunFinish,
  agentProposeAction,
  agentPendingApprovals,
  agentApprovedUnexecuted,
  agentActionExecuted,
  agentMetricRecord,
  agentScorecard,
  agentStatus,
  agentRunRequestsPending,
  agentRunRequest,
  agentsPauseAll,
]
