import { z } from 'zod'
import { RISKS } from '@/lib/agents/risk-policy'
import {
  agentRef,
  finishRunInput,
  listAgentsFilters,
  proposeActionInput,
  recordMetricInput,
  startRunInput,
} from '@/lib/agents/schemas'
import {
  finishRun,
  getScorecard,
  listActions,
  listAgents,
  markExecuted,
  proposeAction,
  recordMetricValue,
  startRun,
  type Db,
} from '@/lib/agents/service'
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
    'Start a run for an agent (slug or uuid). Fails with agent_paused if a person paused it. A repeated idempotency_key returns the existing run with existing: true.',
  inputSchema: startRunInput.omit({ metadata: true }).extend({ agent: agentRef }).strict(),
  handler: async ({ agent, ...input }) => dup(await startRun(db, agent, input)),
})

const agentRunFinish = tool({
  name: 'agent_run_finish',
  description:
    'Finish a run: status succeeded, failed, needs_approval or cancelled, plus summary, items_processed, model, tokens and reported cost in GBP. Finished runs are final.',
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
]
