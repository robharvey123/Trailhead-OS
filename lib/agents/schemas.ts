import { z } from 'zod'
import { agentBriefInput } from '@/lib/agents/brief'
import { RISKS } from '@/lib/agents/risk-policy'
import {
  AGENT_STATUSES,
  DEPARTMENTS,
  FINISH_STATUSES,
  METRIC_UNITS,
  PERMISSION_LEVELS,
  PRODUCTS,
  RUN_REQUEST_STATUSES,
  RUN_TRIGGERS,
} from '@/lib/agents/types'

/**
 * Input schemas for the agent API. Shared by the Cowork REST routes (strict:
 * unknown fields are a 400) and the MCP tools, so both validate the same way.
 * String lengths are bounded everywhere.
 */

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug must be lower-case words joined by hyphens').max(64)
const shortText = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const uuid = z.string().uuid()
const nonNegInt = z.number().int().min(0)
const jsonObject = z.record(z.string(), z.unknown())

export const agentRef = z.string().trim().min(1).max(64).describe('agent slug or uuid')

export const listAgentsFilters = z.object({
  status: z.enum(AGENT_STATUSES).optional(),
  department: z.enum(DEPARTMENTS).optional(),
  product: z.enum(PRODUCTS).optional(),
})

export const createAgentInput = z
  .object({
    slug,
    name: shortText(120),
    department: z.enum(DEPARTMENTS),
    product: z.enum(PRODUCTS).nullable().optional(),
    workstream: z.string().trim().max(40).nullable().optional(),
    description: optionalText(2000),
    owner_label: shortText(60).optional(),
    schedule: optionalText(120),
    permission_level: z.enum(PERMISSION_LEVELS).optional(),
  })
  .strict()

export const updateAgentInput = z
  .object({
    name: shortText(120).optional(),
    description: optionalText(2000),
    schedule: optionalText(120),
    status: z.enum(AGENT_STATUSES).optional(),
    permission_level: z.enum(PERMISSION_LEVELS).optional(),
  })
  .strict()

export const startRunInput = z
  .object({
    trigger: z.enum(RUN_TRIGGERS).optional(),
    summary: optionalText(4000),
    engagement_id: uuid.nullable().optional(),
    idempotency_key: z.string().trim().min(1).max(200).nullable().optional(),
    metadata: jsonObject.optional(),
    /** Claim a queued run request. The run starts as trigger manual with the request's note in metadata. */
    request_id: uuid.optional(),
  })
  .strict()

export const finishRunInput = z
  .object({
    status: z.enum(FINISH_STATUSES),
    summary: optionalText(4000),
    items_processed: nonNegInt.optional(),
    model: optionalText(120),
    tokens_in: nonNegInt.optional(),
    tokens_out: nonNegInt.optional(),
    cost_gbp: z.number().min(0).max(100000).optional(),
    error: optionalText(4000),
    metadata: jsonObject.optional(),
    /** The morning brief shown on /agents/command. Chief of Staff runs only. */
    brief: agentBriefInput.optional(),
  })
  .strict()

export const proposeActionInput = z
  .object({
    action_type: z.string().regex(/^[a-z0-9_]{1,64}$/, 'action_type must be snake_case, up to 64 characters'),
    title: shortText(300),
    payload: jsonObject,
    risk: z.enum(RISKS).optional(),
    target_table: z.string().trim().regex(/^[a-z0-9_]{1,63}$/).nullable().optional(),
    target_id: uuid.nullable().optional(),
    dedupe_key: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict()

export const markExecutedInput = z
  .object({
    executed_at: z.string().datetime({ offset: true }).optional(),
    execution_result: z.unknown().optional(),
  })
  .strict()

export const defineMetricInput = z
  .object({
    key: z.string().regex(/^[a-z0-9_]{1,64}$/, 'key must be snake_case'),
    label: shortText(120),
    unit: z.enum(METRIC_UNITS).optional(),
    higher_is_better: z.boolean().optional(),
    target: z.number().nullable().optional(),
  })
  .strict()

export const recordMetricInput = z
  .object({
    week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'week_start must be YYYY-MM-DD'),
    value: z.number(),
    note: optionalText(1000),
  })
  .strict()

export const pauseAllInput = z
  .object({ reason: optionalText(500) })
  .strict()

export const runRequestInput = z
  .object({ note: optionalText(500) })
  .strict()

export const listRunRequestsFilters = z.object({
  agent: agentRef.optional(),
  status: z.enum(RUN_REQUEST_STATUSES).optional(),
})

export type CreateAgentInput = z.infer<typeof createAgentInput>
export type UpdateAgentInput = z.infer<typeof updateAgentInput>
export type StartRunInput = z.infer<typeof startRunInput>
export type FinishRunInput = z.infer<typeof finishRunInput>
export type ProposeActionInput = z.infer<typeof proposeActionInput>
export type MarkExecutedInput = z.infer<typeof markExecutedInput>
export type DefineMetricInput = z.infer<typeof defineMetricInput>
export type RecordMetricInput = z.infer<typeof recordMetricInput>
export type PauseAllInput = z.infer<typeof pauseAllInput>
export type RunRequestInput = z.infer<typeof runRequestInput>
