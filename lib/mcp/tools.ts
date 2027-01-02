import { z } from 'zod'
import { booksTools } from '@/lib/mcp/books-tools'
import { agentTools } from '@/lib/mcp/agent-tools'
import { meetingTools } from '@/lib/mcp/meeting-tools'
import { getCoworkBriefing } from '@/lib/cowork-briefing'
import {
  bulkCreateEngagementTasks,
  listProjectEngagementTasks,
  updateEngagementTask,
} from '@/lib/db/engagement-tasks'
import { periodHoursFor } from '@/lib/db/engagements'
import { billingPeriodFromStart, clampStartDay } from '@/lib/engagements/periods'
import { getProjectById, getProjects } from '@/lib/db/projects'
import {
  createCoworkProject,
  createProjectMilestone,
  createProjectPhase,
  deleteProjectMilestone,
  deleteProjectPhase,
  updateCoworkProject,
  updateProjectMilestone,
  updateProjectPhase,
} from '@/lib/cowork-projects'
import { addCoworkTaskComment, createCoworkTask, listCoworkTasks, parseTaskPriority, updateCoworkTask } from '@/lib/cowork-tasks'
import type { createClient as createServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { getOwnerUserId } from '@/lib/auth/owner'
import { getSalesDashboard, getSalesQueue, OUTCOME_CODES, PIPELINE_STAGES } from '@/lib/sales/queue'
import {
  accountCounts,
  findAccountByExactName,
  formatAccount,
} from '@/lib/cowork-api'
import { createCoworkAccount, updateCoworkAccount } from '@/lib/cowork-accounts'
import { createProspectContact, updateCoworkContact } from '@/lib/cowork-contacts'
import { screenContacts } from '@/lib/ctps/screen'
import { updateCoworkCalendarEvent } from '@/lib/cowork-calendar'
import { updateCoworkEnquiry } from '@/lib/cowork-enquiries'
import { updateCoworkSettings } from '@/lib/cowork-settings'
import { deleteCoworkTouchpoint } from '@/lib/cowork-touchpoints'
import { ACCOUNT_SIZE_OPTIONS } from '@/lib/crm/account-options'
import { formatMoney } from '@/lib/money'
import {
  addTier1,
  confirmEngagementDocumentUpload,
  createEngagement,
  createEngagementDocumentUpload,
  deleteCoworkTimeEntry,
  deleteEngagementDocument,
  engagementMonthUsage,
  getEngagementDetail,
  getEngagementRow,
  getMilestones,
  listEngagementDocuments,
  listEngagements as listEngagementsFn,
  logTime,
  patchCoworkTimeEntry,
  raiseMilestoneInvoiceByAccount,
  setMilestone,
  updateEngagement,
  uploadEngagementDocument,
} from '@/lib/cowork-engagements'
import {
  createCoworkInvoice,
  deleteCoworkInvoice,
  deleteCoworkPayment,
  listCoworkInvoices,
  relinkCoworkInvoice,
  setInvoiceStatus,
  updateCoworkPayment,
} from '@/lib/cowork-invoices'
import { billCoworkExpenses, createCoworkExpense, listCoworkExpenses, unbilledExpensesFor } from '@/lib/cowork-expenses'
import {
  QUOTE_CREATE_STATUSES,
  QUOTE_LINE_ITEM_TYPES,
  QUOTE_PRICING_TYPES,
  QUOTE_STATUSES,
  QUOTE_UPDATE_STATUSES,
  createCoworkQuote,
  deleteCoworkQuote,
  getCoworkQuoteDetail,
  listCoworkQuotes,
  publishCoworkQuote,
  quoteCreatedSummary,
  quoteDeletedSummary,
  quoteUpdatedSummary,
  revokeCoworkQuoteLink,
  updateCoworkQuote,
} from '@/lib/cowork-quotes'
import { getCampaignDetail, listCampaigns } from '@/lib/cowork-outreach'
import {
  coworkCreateRfiSchema,
  coworkUpdateItemsSchema,
  createCoworkRfi,
  getCoworkRfi,
  getCoworkRfiExport,
  listCoworkRfis,
  regenerateCoworkRfiLink,
  revokeCoworkRfiLink,
  updateCoworkRfiItems,
} from '@/lib/cowork-rfi'
import { RFI_REQUEST_STATUSES } from '@/lib/rfi/types'
import { listCoworkActivity, recordCoworkWrite } from '@/lib/cowork-audit'
import {
  ENGAGEMENT_TASK_PRIORITIES,
  ENGAGEMENT_TASK_STATUSES,
  type EngagementTaskStatus,
  type ProjectStatus,
} from '@/lib/types'

/**
 * MCP tool layer for Trailhead OS. Each tool is a thin adapter over the existing
 * Cowork helpers (`lib/cowork-*.ts`) and `lib/db/*` modules — no business logic
 * lives here. Handlers throw on validation/IO failure; the MCP route wraps thrown
 * errors into tool error responses (do not catch-and-return-ok).
 *
 * Trailhead OS is single-user, so there is no org/user scoping. All DB access
 * runs through the service-role client (same as the Cowork REST API).
 */

// The `lib/db/*` helpers default to the cookie-scoped RLS client but accept an
// optional client. MCP has no user session, so we hand them the service client.
// The two clients are structurally the same SupabaseClient class; this single
// documented cast bridges the (untyped) generics.
type DbClient = Awaited<ReturnType<typeof createServerClient>>
const db = supabaseService as unknown as DbClient

// ── Shared enums (kept in sync with lib/types.ts and the Cowork API) ──────────

const projectStatus = z.enum(['planning', 'active', 'on_hold', 'completed', 'cancelled'])
const engagementTaskStatus = z.enum(ENGAGEMENT_TASK_STATUSES as [string, ...string[]])
const engagementTaskPriority = z.enum(ENGAGEMENT_TASK_PRIORITIES as [string, ...string[]])
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')

// ── Tool registry types ───────────────────────────────────────────────────────

export interface McpTool {
  name: string
  description: string
  inputSchema: z.ZodTypeAny
  handler: (input: unknown) => Promise<unknown>
}

/**
 * Build a tool from a typed config. The stored handler validates its input with
 * the schema before delegating, so a thrown ZodError surfaces as a tool error.
 */
function defineTool<S extends z.ZodTypeAny, O>(config: {
  name: string
  description: string
  inputSchema: S
  handler: (input: z.infer<S>) => Promise<O>
}): McpTool {
  return {
    name: config.name,
    description: config.description,
    inputSchema: config.inputSchema,
    handler: async (input: unknown) => config.handler(config.inputSchema.parse(input)),
  }
}

// ── Tools ─────────────────────────────────────────────────────────────────────

export const whoami = defineTool({
  name: 'whoami',
  description:
    'Returns server identity and version. Use to confirm the MCP connection is healthy.',
  inputSchema: z.object({}),
  handler: async () => ({
    server: 'trailhead-os',
    version: '1.0.0',
    status: 'ok',
    message: 'Trailhead OS MCP v1, ok',
    identity: 'cowork-token',
  }),
})

export const listProjects = defineTool({
  name: 'list_projects',
  description:
    'List projects, optionally filtered by status. Returns summary rows with task counts and next milestone.',
  inputSchema: z.object({
    status: projectStatus.optional(),
  }),
  handler: async (input) =>
    getProjects({ status: input.status as ProjectStatus | undefined }, db),
})

/** The parent engagement of a project, for get_project. Null when standalone. */
async function projectEngagementRef(engagementId: string | null) {
  if (!engagementId) return null
  const { data } = await db
    .from('engagements')
    .select('id, code, name, status, end_client:accounts!end_client_account_id(id,name)')
    .eq('id', engagementId)
    .maybeSingle()
  return data ?? { id: engagementId }
}

export const getProject = defineTool({
  name: 'get_project',
  description:
    'Get one project by id with its parent engagement (null for a standalone project), phases, milestones, and counts (tasks, completed tasks, contacts). Commercial terms (rates, hours, invoicing) are on the engagement: call get_engagement for those.',
  inputSchema: z.object({
    id: z.string().min(1).optional(),
    project_id: z.string().min(1).optional(),
  }),
  handler: async (input) => {
    const projectId = input.id ?? input.project_id
    if (!projectId) throw new Error('id (or project_id) is required')
    const project = await getProjectById(projectId, db)
    if (!project) throw new Error(`Project not found: ${projectId}`)
    return {
      id: project.id,
      name: project.name,
      status: project.status,
      workstream: project.workstream
        ? { slug: project.workstream.slug, label: project.workstream.label }
        : null,
      account: project.account ? { id: project.account.id, name: project.account.name } : null,
      engagement: await projectEngagementRef(project.engagement_id ?? null),
      brief: project.brief,
      description: project.description,
      start_date: project.start_date,
      end_date: project.end_date,
      estimated_end_date: project.estimated_end_date,
      ai_planned: project.ai_planned,
      phases: project.phases.map((phase) => ({
        id: phase.id,
        name: phase.name,
        description: phase.description,
        sort_order: phase.sort_order,
        start_date: phase.start_date,
        end_date: phase.end_date,
      })),
      milestones: project.milestones.map((milestone) => ({
        id: milestone.id,
        name: milestone.name,
        date: milestone.date,
        completed: milestone.completed,
      })),
      counts: {
        tasks: project.tasks.length,
        completed_tasks: project.tasks.filter((task) => Boolean(task.completed_at)).length,
        phases: project.phases.length,
        milestones: project.milestones.length,
        contacts: project.contacts.length,
      },
    }
  },
})

export const updateProjectTool = defineTool({
  name: 'update_project',
  description:
    'Patch a project. A project is delivery only (dates, phases, milestones, tasks); rates, hours and invoicing live on its engagement (use update_engagement), so hourly_rate and currency are refused here. Supply only the fields to change: name, description, brief, status, start_date, end_date, estimated_end_date, workstream (slug), tier (pricing tier slug), colour, account_id, engagement_id. Setting engagement_id links the project to an engagement: the project takes the engagement’s end client, its tasks move under the engagement, and its time with no engagement is picked up (time already on an engagement is never moved). null makes it a standalone project. Linking is refused (409) when the engagement’s end client differs from the project’s account. account_id only matters for standalone projects or internal engagements with no end client.',
  inputSchema: z.object({
    id: z.string().min(1).optional(),
    project_id: z.string().min(1).optional(),
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    status: projectStatus.optional(),
    start_date: isoDate.nullable().optional(),
    end_date: isoDate.nullable().optional(),
    brief: z.string().nullable().optional(),
    estimated_end_date: isoDate.nullable().optional(),
    workstream: z.string().optional(),
    tier: z.string().nullable().optional(),
    // Accepted only so the refusal can say where these live (the engagement).
    hourly_rate: z.number().nonnegative().nullable().optional(),
    currency: z.string().nullable().optional(),
    colour: z.string().nullable().optional(),
    account_id: z.string().uuid().nullable().optional(),
    engagement_id: z.string().uuid().nullable().optional(),
  }),
  handler: async (input) => {
    const { id, project_id, ...rest } = input
    const projectId = id ?? project_id
    if (!projectId) throw new Error('id (or project_id) is required')
    const body = Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined)
    )
    return updateCoworkProject(projectId, body)
  },
})

export const updateProjectMilestoneTool = defineTool({
  name: 'update_project_milestone',
  description:
    'Patch one project milestone: completed (stamps/clears completed_at), date, name, description. Use get_project to find milestone ids.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    milestone_id: z.string().min(1),
    completed: z.boolean().optional(),
    date: isoDate.optional(),
    name: z.string().optional(),
    description: z.string().nullable().optional(),
  }),
  handler: async (input) => {
    const { project_id, milestone_id, ...rest } = input
    const body = Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined)
    )
    return updateProjectMilestone(project_id, milestone_id, body)
  },
})

export const listEngagementTasks = defineTool({
  name: 'list_engagement_tasks',
  description:
    'List engagement_tasks (the ticket board) scoped to one project, optionally filtered by status (backlog|in_progress|review|done|cancelled) and/or priority (low|normal|high|urgent — note "normal", not "medium").',
  inputSchema: z.object({
    project_id: z.string().min(1),
    status: engagementTaskStatus.optional(),
    priority: engagementTaskPriority.optional(),
  }),
  handler: async (input) =>
    listProjectEngagementTasks(
      input.project_id,
      {
        status: input.status as never,
        priority: input.priority as never,
      },
      db
    ),
})

export const bulkCreateEngagementTasksTool = defineTool({
  name: 'bulk_create_engagement_tasks',
  description:
    'Insert many engagement_tasks against one project in a single call — for importing a roadmap from Claude. Tasks inherit the project’s engagement. Per task: status is backlog|in_progress|review|done|cancelled and priority is low|normal|high|urgent (engagement tickets use "normal", not "medium").',
  inputSchema: z.object({
    project_id: z.string().min(1),
    tasks: z
      .array(
        z.object({
          title: z.string().min(1),
          description: z.string().nullable().optional(),
          status: engagementTaskStatus.optional(),
          priority: engagementTaskPriority.optional(),
          due_date: isoDate.nullable().optional(),
          labels: z.array(z.string()).optional(),
        })
      )
      .min(1)
      .max(200),
  }),
  handler: async (input) =>
    bulkCreateEngagementTasks(
      input.project_id,
      input.tasks.map((task) => ({
        title: task.title,
        description: task.description,
        status: task.status as never,
        priority: task.priority as never,
        due_date: task.due_date,
        labels: task.labels,
      })),
      db
    ),
})

export const updateEngagementTaskTool = defineTool({
  name: 'update_engagement_task',
  description:
    'Patch an engagement task (ticket board). Supply only the fields to change: title, description, status (backlog|in_progress|review|done|cancelled), priority (low|normal|high|urgent — "normal", not "medium"), due_date, labels, position.',
  inputSchema: z.object({
    id: z.string().min(1),
    title: z.string().optional(),
    description: z.string().nullable().optional(),
    status: engagementTaskStatus.optional(),
    priority: engagementTaskPriority.optional(),
    due_date: isoDate.nullable().optional(),
    labels: z.array(z.string()).optional(),
    position: z.number().optional(),
  }),
  handler: async (input) => {
    const { id, ...patch } = input
    return updateEngagementTask(
      id,
      {
        title: patch.title,
        description: patch.description,
        status: patch.status as never,
        priority: patch.priority as never,
        due_date: patch.due_date,
        labels: patch.labels,
        position: patch.position,
      },
      db
    )
  },
})

export const addNoteTool = defineTool({
  name: 'add_note',
  description:
    'Add a comment to a task (shows on the task page in /tasks). Provide task_id and body; an optional title is prepended as the first line.',
  inputSchema: z.object({
    task_id: z.string().min(1),
    title: z.string().optional(),
    body: z.string().optional(),
  }),
  handler: async (input) => {
    const text = [input.title?.trim(), input.body?.trim()].filter(Boolean).join('\n\n')
    return addCoworkTaskComment(input.task_id, text)
  },
})

export const briefing = defineTool({
  name: 'briefing',
  description:
    "Today's brief: engagement tasks owned by you or unassigned (due today / overdue, newest 25 plus overdue_count / due this week), calendar events, new enquiries, invoice totals, and agents (pending approvals, failed runs, reported spend, paused agents).",
  inputSchema: z.object({}),
  handler: async () => getCoworkBriefing(),
})

// ── Engagements / time / milestones / invoices (delegate to shared modules) ───

// Every engagement argument takes either form: the uuid, or the human code Rob
// actually uses (e.g. QOLA-UKEU-26). getEngagementRow does the lookup.
const engagementRef = z
  .string()
  .min(1)
  .describe('engagement code (e.g. QOLA-UKEU-26) or uuid')

/**
 * The time-entry link resolver in lib/time/links works in uuids (it is shared
 * with the REST routes), but Rob and Claude both talk in engagement codes.
 * Translate at the MCP boundary so every tool here accepts either form — and get
 * a clear "Engagement not found" instead of an FK error on a bad id.
 */
async function engagementUuid(ref: string): Promise<string> {
  return (await getEngagementRow(ref)).id
}

export const listEngagementsTool = defineTool({
  name: 'list_engagements',
  description: 'Active engagements with hours used this month and billing position. Filter by status/account. Use this to look up an engagement code (e.g. QOLA-UKEU-26) when you only know the client name.',
  inputSchema: z.object({ status: z.string().optional(), account: z.string().optional(), limit: z.number().optional() }),
  handler: async (input) => listEngagementsFn({ status: input.status as never, accountId: undefined, limit: input.limit }),
})

export const getEngagementTool = defineTool({
  name: 'get_engagement',
  description: 'Full engagement detail (hours, tier-1, billing, contributors, projects). Accepts the engagement code (e.g. QOLA-UKEU-26) or the uuid.',
  inputSchema: z.object({ id: engagementRef }),
  handler: async (input) => getEngagementDetail(input.id),
})

// ── Engagement lifecycle ──────────────────────────────────────────────────────

// Mirrors lib/types.ts. Client types are billable, internal ones are not (the DB
// derives is_billable from the type), which is why the tool descriptions say so:
// picking the wrong type silently makes every logged hour non-billable.
const engagementType = z.enum(['client_consulting', 'client_app_build', 'internal_app_build', 'internal_ops'])
const engagementStatus = z.enum(['Draft', 'Active', 'Paused', 'Completed', 'Terminated'])
const approvalThresholds = z.object({
  hours_overage_hours: z.number().optional(),
  travel_amount_gbp: z.number().optional(),
  slotting_fees_required: z.boolean().optional(),
  exhibition_required: z.boolean().optional(),
  third_party_costs_required: z.boolean().optional(),
})

/** Commercial terms, shared by create and update so the two cannot drift. */
const engagementTerms = {
  code: z.string().nullable().optional().describe('short human reference, e.g. QOLA-UKEU-26; must be unique'),
  currency: z.string().optional().describe('ISO code, default GBP'),
  retainer_amount_monthly: z.number().nullable().optional(),
  included_hours_monthly: z.number().nullable().optional().describe('monthly hours the retainer covers; engagement_hours_check measures against this'),
  day_rate: z.number().nullable().optional(),
  performance_fee_default: z.number().nullable().optional().describe('default Tier 1 listing fee per account'),
  end_date: isoDate.nullable().optional(),
  notice_period_days: z.number().nullable().optional(),
  auto_renews: z.boolean().optional(),
  renewal_term_months: z.number().nullable().optional(),
  billing_month_start_day: z.number().int().min(1).max(28).optional().describe('day the billing month rolls over, 1-28 (e.g. 15 = 15th to 14th). Default 1 = calendar month'),
  approval_thresholds: approvalThresholds.optional().describe('spend/hours levels above which Rob must approve'),
  notes: z.string().nullable().optional(),
}

export const createEngagementTool = defineTool({
  name: 'create_engagement',
  description:
    'Create an engagement (a contracted piece of work for one end client — the thing time, expenses, invoices and Tier 1 listings all hang off). Required: name, start_date, and the end client, which you may give as end_client_account_name (matched case-insensitively on the exact name) instead of a uuid — use find_account or create_account first if you are unsure it exists. engagement_type is client_consulting | client_app_build | internal_app_build | internal_ops and defaults to client_consulting; the two client types are billable and the two internal ones are NOT, so an internal type makes every hour logged against it non-billable at a 0 rate. status is Draft | Active | Paused | Completed | Terminated and defaults to Draft — set Active if work starts now. Set code (e.g. QOLA-UKEU-26) so you and Rob can refer to it by name afterwards; a duplicate code is refused (409). billed_via_account_* differs from the end client only when a third party pays (e.g. billing a distributor for a brand’s work).',
  inputSchema: z.object({
    name: z.string().min(1),
    start_date: isoDate,
    end_client_account_id: z.string().optional(),
    end_client_account_name: z.string().optional().describe('exact account name; one of end_client_account_id / end_client_account_name is required'),
    billed_via_account_id: z.string().nullable().optional(),
    billed_via_account_name: z.string().optional().describe('only when someone other than the end client is invoiced'),
    engagement_type: engagementType.optional(),
    status: engagementStatus.optional(),
    ...engagementTerms,
  }),
  handler: async (input) => {
    const body = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
    const engagement = await createEngagement(body)
    void recordCoworkWrite({
      action: 'create', entity: 'engagement', entityId: engagement.id,
      entityLabel: engagement.code ?? engagement.name, engagementId: engagement.id,
      summary: `Created engagement "${engagement.name}"${engagement.code ? ` (${engagement.code})` : ''}, end client ${engagement.end_client?.name ?? '—'}, status ${engagement.status}`,
      payload: body,
    })
    return engagement
  },
})

export const updateEngagementTool = defineTool({
  name: 'update_engagement',
  description:
    'Amend an engagement (code like QOLA-UKEU-26, or uuid). Supply only the fields to change — an empty patch is refused. Use it to activate a draft (status:"Active"), revise terms mid-engagement (included_hours_monthly, retainer_amount_monthly, day_rate, performance_fee_default), set an end_date or notice, or fix a name or code. Two to be careful with: changing engagement_type between a client and an internal type flips whether the engagement is billable, and changing billing_month_start_day moves every billing period boundary, so hours already reported for a month can land in a different one. Neither this nor anything else re-rates time already logged — rate_snapshot on an existing entry is history; amend those with update_time_entry. There is no delete: end an engagement with status "Completed" or "Terminated".',
  inputSchema: z.object({
    engagement: engagementRef,
    name: z.string().optional(),
    status: engagementStatus.optional(),
    engagement_type: engagementType.optional(),
    start_date: isoDate.optional().describe('cannot be cleared'),
    end_client_account_id: z.string().optional(),
    end_client_account_name: z.string().optional(),
    billed_via_account_id: z.string().nullable().optional(),
    billed_via_account_name: z.string().optional(),
    ...engagementTerms,
  }),
  handler: async (input) => {
    const { engagement: ref, ...rest } = input
    // updateEngagement branches on `!== undefined`, so an unsupplied key must not
    // reach it — otherwise a nullable field would read as "clear this".
    const body = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined))
    const engagement = await updateEngagement(ref, body)
    void recordCoworkWrite({
      action: 'update', entity: 'engagement', entityId: engagement.id,
      entityLabel: engagement.code ?? engagement.name, engagementId: engagement.id,
      summary: `Updated engagement "${engagement.name}" (${Object.keys(body).join(', ')})`,
      payload: body,
    })
    return engagement
  },
})

export const logTimeTool = defineTool({
  name: 'log_time',
  description: 'Log completed time against an engagement, project or delivery ticket (engagement_tasks). ALWAYS link the entry to an engagement — directly via engagement_id (code like QOLA-UKEU-26, or uuid), or via a task_id/project_id that belongs to one. An entry with no engagement snapshots its rate at 0 and is worth nothing on an invoice or a client report; fix one with update_time_entry. Account and project are DERIVED automatically (task → engagement + project → account), so pass only what you know — a task_id alone produces a fully linked entry. A task_id whose engagement conflicts with an explicit engagement_id is rejected. billable defaults from the engagement (internal engagements log non-billable). Snapshots a rate (explicit → contributor → project → account default); warns if it takes the engagement past its monthly cap. e.g. "log 90 minutes on the Bestway pitch".',
  inputSchema: z.object({
    engagement_id: z.string().optional().describe('engagement code (e.g. QOLA-UKEU-26) or uuid'),
    project_id: z.string().optional(),
    task_id: z.string().optional(),
    account_id: z.string().optional(),
    duration_minutes: z.number().int().positive(),
    entry_date: isoDate.optional(),
    description: z.string().nullable().optional(),
    client_description: z.string().nullable().optional().describe('one line the client may see; internal description never reaches client reports'),
    billable: z.boolean().optional(),
    rate_snapshot: z.number().optional(),
  }),
  handler: async (input) => {
    const body: Record<string, unknown> = { ...input }
    if (input.engagement_id) body.engagement_id = await engagementUuid(input.engagement_id)
    const { entry, warning } = await logTime(body)
    const label = entry.engagement?.code ?? entry.project?.name ?? entry.account?.name ?? 'general'
    void recordCoworkWrite({
      action: 'create', entity: 'time_entry', entityId: entry.id, entityLabel: `${entry.hours}h on ${label}`,
      engagementId: entry.engagement?.id ?? null,
      summary: `Logged ${entry.hours}h on ${label} at £${entry.rate_snapshot}/h${warning ? ` — over cap by ${warning.over_by_hours}h` : ''}`,
      payload: body,
    })
    return warning ? { ...entry, warning } : entry
  },
})

export const updateTimeEntryTool = defineTool({
  name: 'update_time_entry',
  description:
    "Amend a time entry that is already logged (to remove one entirely use delete_time_entry). Supply the entry id plus only the fields to change: duration_minutes, entry_date, description, client_description, billable, task_id, engagement_id, project_id. On a billed entry the links (task_id, engagement_id, project_id, account_id) are frozen and changing them is refused (409); text, duration and date can still be corrected. Links behave as they do on log_time: attaching a task_id backfills its engagement and project, and a task whose engagement contradicts an explicit engagement_id is rejected. The snapshot rate is history and is preserved as-is; it is re-resolved only when the engagement changes (including an unlinked entry gaining one, which is how you fix an entry snapshotted at 0), or on resnapshot_rate:true. An explicit rate_snapshot always wins.",
  inputSchema: z.object({
    id: z.string().min(1),
    duration_minutes: z.number().int().positive().optional(),
    entry_date: isoDate.optional(),
    description: z.string().nullable().optional(),
    client_description: z.string().nullable().optional().describe('one line the client may see; internal description never reaches client reports'),
    billable: z.boolean().optional(),
    task_id: z.string().nullable().optional(),
    engagement_id: z.string().nullable().optional().describe('engagement code (e.g. QOLA-UKEU-26) or uuid; null unlinks'),
    project_id: z.string().nullable().optional(),
    rate_snapshot: z.number().optional(),
    resnapshot_rate: z.boolean().optional(),
  }),
  handler: async (input) => {
    const { id, ...rest } = input
    // Only keys actually supplied may reach the patcher: it branches on `in body`,
    // so an undefined task_id would read as "unlink the task".
    const body = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined))
    if (typeof body.engagement_id === 'string') body.engagement_id = await engagementUuid(body.engagement_id)
    const { entry, warning, rate_change } = await patchCoworkTimeEntry(id, body)
    const label = entry.engagement?.code ?? entry.project?.name ?? entry.account?.name ?? 'general'
    void recordCoworkWrite({
      action: 'update', entity: 'time_entry', entityId: entry.id, entityLabel: `${entry.hours}h on ${label}`,
      engagementId: entry.engagement?.id ?? null,
      summary: `Amended time entry — ${entry.hours}h on ${label} at £${entry.rate_snapshot}/h${rate_change ? ` (rate ${rate_change.from}→${rate_change.to}: ${rate_change.reason})` : ''}`,
      payload: body,
    })
    return { ...entry, ...(warning ? { warning } : {}), ...(rate_change ? { rate_change } : {}) }
  },
})

export const setMilestoneGateTool = defineTool({
  name: 'set_milestone_gate',
  description: 'Set or clear a Tier 1 gate (range_review_decided | go_live_confirmed | first_po_received) for an account on an engagement (code like QOLA-UKEU-26, or uuid). e.g. "Booker range review decided today". Pass date:null to clear.',
  inputSchema: z.object({
    engagement: engagementRef,
    account_id: z.string().optional(),
    account_name: z.string().optional(),
    gate: z.enum(['range_review_decided', 'go_live_confirmed', 'first_po_received']),
    date: isoDate.nullable(),
  }),
  handler: async (input) => {
    const engagement = await getEngagementRow(input.engagement)
    let accountId = input.account_id
    if (!accountId && input.account_name) {
      const acc = await findAccountByExactName(input.account_name)
      if (!acc) throw new Error(`Account not found: ${input.account_name}`)
      accountId = acc.id
    }
    if (!accountId) throw new Error('account_id or account_name is required')
    const prior = (await getMilestones(input.engagement)).find((m) => m.account_id === accountId)
    const milestone = await setMilestone(input.engagement, accountId, { gate: input.gate, date: input.date })
    void recordCoworkWrite({
      action: 'update', entity: 'tier1_milestone', entityId: milestone.id,
      entityLabel: `${milestone.account?.name ?? 'account'} — Tier 1`, engagementId: engagement.id,
      summary: `Set ${input.gate} for ${milestone.account?.name ?? 'an account'} on ${engagement.name}${milestone.is_complete ? ' — all three gates now complete' : ''}`,
      before: {
        range_review_decided_at: prior?.range_review_decided_at ?? null,
        go_live_confirmed_at: prior?.go_live_confirmed_at ?? null,
        first_po_received_at: prior?.first_po_received_at ?? null,
      },
      payload: input as Record<string, unknown>,
    })
    return milestone
  },
})

export const raiseListingInvoiceTool = defineTool({
  name: 'raise_listing_invoice',
  description: 'Raise the Tier 1 performance-fee invoice from a completed milestone (engagement + account). The engagement takes its code (e.g. QOLA-UKEU-26) or uuid.',
  inputSchema: z.object({ engagement: engagementRef, account_id: z.string().min(1) }),
  handler: async (input) => {
    const engagement = await getEngagementRow(input.engagement)
    const invoice = await raiseMilestoneInvoiceByAccount(input.engagement, input.account_id)
    const fee = invoice.line_items?.[0]?.unit_price ?? 0
    void recordCoworkWrite({
      action: 'create', entity: 'invoice', entityId: invoice.id, entityLabel: invoice.invoice_number, engagementId: engagement.id,
      summary: `Raised ${invoice.invoice_number}, £${Number(fee).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, Tier 1 listing fee, ${engagement.name}`,
      payload: input as Record<string, unknown>,
    })
    return invoice
  },
})

export const listInvoicesTool = defineTool({
  name: 'list_invoices',
  description: 'List invoices, filterable by status and engagement (code like QOLA-UKEU-26, or uuid). Excludes soft-deleted.',
  inputSchema: z.object({ status: z.string().optional(), engagement: engagementRef.optional(), limit: z.number().optional() }),
  handler: async (input) => {
    const engagementId = input.engagement ? (await getEngagementRow(input.engagement)).id : null
    return listCoworkInvoices({ status: input.status, engagementId, limit: input.limit })
  },
})

export const raiseInvoiceTool = defineTool({
  name: 'raise_invoice',
  description: 'Create a retainer/overage invoice. line_items:[{description,qty,unit_price}]; engagement_id (code like QOLA-UKEU-26, or uuid) links it and defaults the account.',
  inputSchema: z.object({
    line_items: z.array(z.object({ description: z.string(), qty: z.number(), unit_price: z.number() })).min(1),
    engagement_id: engagementRef.optional(),
    account_name: z.string().optional(),
    status: z.enum(['draft', 'sent']).optional(),
    due_date: isoDate.optional(),
    vat_rate: z.number().optional(),
    notes: z.string().optional(),
    expense_ids: z.array(z.string()).optional().describe('unbilled billable expense ids to pull onto the invoice as line items'),
    include_unbilled_expenses: z.boolean().optional().describe('true = pull every unbilled billable expense on the engagement (or account) onto the invoice'),
  }),
  handler: async (input) => {
    const { invoice, engagement } = await createCoworkInvoice(input as Record<string, unknown>)
    const gbp = `£${invoice.total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    void recordCoworkWrite({
      action: 'create', entity: 'invoice', entityId: invoice.id, entityLabel: invoice.invoice_number, engagementId: engagement?.id ?? null,
      summary: `Raised ${invoice.status} invoice ${invoice.invoice_number}, ${gbp}, ${invoice.title}${invoice.account ? `, ${invoice.account.name}` : ''}${engagement ? ` (${engagement.name})` : ''}`,
      payload: input as Record<string, unknown>,
    })
    return invoice
  },
})

export const markInvoicePaidTool = defineTool({
  name: 'mark_invoice_paid',
  description: 'Mark an invoice paid (records a ledger payment for the outstanding balance today) or set another status. id is the invoice uuid. For partial or back-dated payments use POST /api/cowork/invoices/{id}/payments.',
  inputSchema: z.object({ id: z.string().min(1), status: z.enum(['draft', 'sent', 'paid', 'overdue', 'cancelled']).optional() }),
  handler: async (input) => {
    const { invoice, before } = await setInvoiceStatus(input.id, input.status ?? 'paid')
    void recordCoworkWrite({
      action: 'update', entity: 'invoice', entityId: invoice.id, entityLabel: invoice.invoice_number,
      summary: `Marked invoice ${invoice.invoice_number} ${invoice.status} (was ${before.status})`,
      before, payload: { status: invoice.status },
    })
    return invoice
  },
})

export const findAccountTool = defineTool({
  name: 'find_account',
  description: 'Find an account by exact (case-insensitive) name. Returns the row or null — use before creating to avoid duplicates.',
  inputSchema: z.object({ name: z.string().min(1) }),
  handler: async (input) => {
    const acc = await findAccountByExactName(input.name)
    if (!acc) return null
    const { contacts, openTasks } = await accountCounts([acc.id])
    return formatAccount(acc as never, { contacts: contacts.get(acc.id) ?? 0, open_tasks: openTasks.get(acc.id) ?? 0 })
  },
})

const accountSize = z.enum(ACCOUNT_SIZE_OPTIONS as unknown as [string, ...string[]])

/** Account fields shared by create_account and update_account. */
const accountFields = {
  website: z.string().nullable().optional(),
  industry: z.string().nullable().optional(),
  status: z.string().optional().describe('prospect|contacted|active|listed|declined|on_hold|inactive|archived'),
  channel: z.string().nullable().optional(),
  source: z.string().nullable().optional(),
  address_line1: z.string().nullable().optional(),
  address_line2: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  postcode: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  hq_address: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  default_hourly_rate: z.number().nonnegative().nullable().optional(),
  workstream: z.string().nullable().optional().describe('workstream slug'),
  size: accountSize.nullable().optional(),
  email_contact: z.string().nullable().optional(),
  vat_number: z.string().nullable().optional(),
  company_number: z.string().nullable().optional(),
  billing_email: z.string().nullable().optional().describe('where invoices go; used for the invoice bill-to email'),
  payment_terms_days: z.number().int().nonnegative().nullable().optional().describe('sets the due date on new invoices'),
  po_required: z.boolean().optional(),
}

export const createAccountTool = defineTool({
  name: 'create_account',
  description: 'Create an account, duplicate-safe: on a case-insensitive name match it returns the existing row (existing:true) and creates nothing. Accepts the billing fields too (vat_number, company_number, billing_email, payment_terms_days, po_required).',
  inputSchema: z.object({ name: z.string().min(1), ...accountFields }),
  handler: async (input) => createCoworkAccount(definedOnly(input)),
})

export const updateAccountTool = defineTool({
  name: 'update_account',
  description:
    'Patch an account. Supply the id plus only the fields to change: name, website, industry, status, channel, source, address_line1, address_line2, city, postcode, country, hq_address, notes, tags, default_hourly_rate, workstream (slug), size, email_contact, vat_number, company_number, billing_email, payment_terms_days, po_required. null clears a field. A blank name is refused (400); renaming onto another account\'s name is refused (409). Accounts cannot be deleted from MCP.',
  inputSchema: z.object({ id: z.string().min(1), name: z.string().optional(), ...accountFields }),
  handler: async ({ id, ...rest }) => updateCoworkAccount(id, definedOnly(rest)),
})

export const addTier1AccountTool = defineTool({
  name: 'add_tier1_account',
  description: 'Attach a target account to an engagement (code like QOLA-UKEU-26, or uuid) as a Tier 1 listing. account_name with create_if_missing creates it.',
  inputSchema: z.object({
    engagement: engagementRef,
    account_id: z.string().optional(),
    account_name: z.string().optional(),
    create_if_missing: z.boolean().optional(),
    notes: z.string().optional(),
  }),
  handler: async (input) => {
    const engagement = await getEngagementRow(input.engagement)
    const tier1 = await addTier1(input.engagement, input as Record<string, unknown>)
    void recordCoworkWrite({
      action: 'create', entity: 'tier1_account', engagementId: engagement.id,
      summary: `Attached a Tier 1 target account to ${engagement.name} (${tier1.length} tracked)`, payload: input as Record<string, unknown>,
    })
    return tier1
  },
})

export const listOutreachCampaignsTool = defineTool({
  name: 'list_outreach_campaigns',
  description: 'List outreach campaigns with their stats (pipeline reporting).',
  inputSchema: z.object({}),
  handler: async () => listCampaigns(),
})

export const getCampaignStatsTool = defineTool({
  name: 'get_campaign_stats',
  description: 'Campaign stats: sends/deliveries/opens/replies, per-recipient status counts, recent replies. id is the campaign uuid.',
  inputSchema: z.object({ id: z.string().min(1) }),
  handler: async (input) => getCampaignDetail(input.id),
})

export const engagementHoursCheckTool = defineTool({
  name: 'engagement_hours_check',
  description:
    "Hours used vs included for an engagement (code like QOLA-UKEU-26, or uuid) for its current billing month, or the billing month that starts in a given YYYY-MM. Billing months follow the engagement's billing_month_start_day (e.g. 15th to 14th); work dated before the start date counts in month one.",
  inputSchema: z.object({ engagement: engagementRef, month: z.string().regex(/^\d{4}-\d{2}$/).optional() }),
  handler: async (input) => {
    if (!input.month) return engagementMonthUsage(input.engagement)
    const e = await getEngagementRow(input.engagement)
    const day = clampStartDay(e.billing_month_start_day)
    const h = await periodHoursFor(e, `${input.month}-${String(day).padStart(2, '0')}`, db)
    const period = billingPeriodFromStart(h.period_start, e)
    return {
      engagement_id: e.id,
      month: input.month,
      period_start: period.start,
      period_end: period.end,
      used: h.used,
      included: e.included_hours_monthly,
      over: h.used - (e.included_hours_monthly ?? 0),
    }
  },
})

export const uploadEngagementDocumentTool = defineTool({
  name: 'upload_engagement_document',
  description: 'Upload a small document to an engagement (code like QOLA-UKEU-26, or uuid) in ONE call. Provide file_name plus content (utf-8 text, e.g. a markdown note) or content_base64. Optional title and mime_type. Base64 is expensive — ~30k tokens for an 88 KB PDF — so for a PDF, image, deck or spreadsheet use create_engagement_document_upload instead.',
  inputSchema: z.object({
    engagement: engagementRef,
    file_name: z.string().min(1),
    content_base64: z.string().optional(),
    content: z.string().optional(),
    title: z.string().optional(),
    mime_type: z.string().optional(),
  }),
  handler: async (input) => {
    const { document, engagement } = await uploadEngagementDocument(input.engagement, input as Record<string, unknown>)
    void recordCoworkWrite({
      action: 'create', entity: 'engagement_document', entityId: document.id, entityLabel: document.file_name, engagementId: engagement.id,
      summary: `Uploaded document "${document.title ?? document.file_name}" to ${engagement.name}`,
      payload: { file_name: document.file_name, mime_type: document.mime_type, size_bytes: document.size_bytes },
    })
    return document
  },
})

export const createEngagementDocumentUploadTool = defineTool({
  name: 'create_engagement_document_upload',
  description:
    "Start a large-file upload to an engagement (code like QOLA-UKEU-26, or the uuid) WITHOUT putting the file through the conversation. Use this for PDFs, images, decks and spreadsheets: base64 through upload_engagement_document costs ~30k tokens for an 88 KB PDF, this costs a few hundred. Returns { upload_url, method: 'PUT', headers, expires_at, document_id }. Next: PUT the raw bytes to upload_url with the returned content-type header (e.g. curl -X PUT -H 'content-type: application/pdf' --data-binary @file.pdf '<upload_url>'), then call confirm_engagement_document_upload with the document_id. The document stays invisible until confirmed. For a short markdown or text note, upload_engagement_document in one call is still simpler.",
  inputSchema: z.object({
    engagement: engagementRef,
    file_name: z.string().min(1),
    title: z.string().optional(),
    mime_type: z.string().optional().describe('inferred from the file extension when omitted'),
  }),
  handler: async (input) => createEngagementDocumentUpload(input.engagement, input as Record<string, unknown>),
})

export const confirmEngagementDocumentUploadTool = defineTool({
  name: 'confirm_engagement_document_upload',
  description:
    "Finish an upload started by create_engagement_document_upload: checks the file reached storage, records its size and makes the document live, so it then shows in list_engagement_documents and on the engagement's Documents tab. Errors (and leaves the record pending, so you can retry the PUT) when no file has arrived yet.",
  inputSchema: z.object({ document_id: z.string().min(1) }),
  handler: async (input) => {
    const { document, engagement, already_confirmed } = await confirmEngagementDocumentUpload(input.document_id)
    if (!already_confirmed) {
      void recordCoworkWrite({
        action: 'create', entity: 'engagement_document', entityId: document.id, entityLabel: document.file_name, engagementId: engagement.id,
        summary: `Uploaded document "${document.title ?? document.file_name}" to ${engagement.name}`,
        payload: { file_name: document.file_name, mime_type: document.mime_type, size_bytes: document.size_bytes, via: 'signed_upload' },
      })
    }
    return { ...document, already_confirmed }
  },
})

export const listEngagementDocumentsTool = defineTool({
  name: 'list_engagement_documents',
  description: 'List documents on an engagement (code like QOLA-UKEU-26, or uuid): uploaded files and markdown docs. Uploads still awaiting confirmation are not listed.',
  inputSchema: z.object({ engagement: engagementRef }),
  handler: async (input) => listEngagementDocuments(input.engagement),
})

export const recentCoworkActivityTool = defineTool({
  name: 'recent_cowork_activity',
  description: 'Recent Cowork writes (the change log), newest first. Filter by engagement (code like QOLA-UKEU-26, or uuid) and/or entity.',
  inputSchema: z.object({ engagement: engagementRef.optional(), entity: z.string().optional(), limit: z.number().optional() }),
  handler: async (input) => {
    const engagementId = input.engagement ? (await getEngagementRow(input.engagement)).id : undefined
    return listCoworkActivity({ engagementId, entity: input.entity, limit: input.limit })
  },
})

export const logExpenseTool = defineTool({
  name: 'log_expense',
  description: 'Record a business expense, optionally against an engagement (code like QOLA-UKEU-26, or uuid), project or account. Links are DERIVED (project → engagement + account, engagement → end-client account). billable defaults to true on a billable engagement. Amount is in the expense\'s own currency (default GBP). e.g. "log £38.50 train to Bestway meeting on Qola, billable".',
  inputSchema: z.object({
    description: z.string().min(1),
    amount: z.number().positive(),
    date: isoDate.optional(),
    currency: z.string().optional(),
    ledger_account_code: z
      .string()
      .regex(/^[0-9]{4}$/)
      .optional()
      .describe('Books nominal account the cost posts to, e.g. 6000 Travel, 6010 Subsistence, 6100 Software, 6110 Subscriptions, 6200 Equipment under £1,000, 6300 Accountancy, 6310 Legal and professional, 6400 Advertising and marketing, 6500 Telephone and internet, 6600 Office costs, 6700 Insurance, 6800 Bank charges, 6900 Other. Use books_accounts for the full chart. Default 6900.'),
    category: z
      .enum(['travel', 'software', 'equipment', 'meals', 'subscriptions', 'other'])
      .optional()
      .describe('Deprecated shortcut for ledger_account_code. Ignored when ledger_account_code is given.'),
    engagement_id: engagementRef.optional(),
    project_id: z.string().optional(),
    account_id: z.string().optional(),
    account_name: z.string().optional(),
    billable: z.boolean().optional(),
    tax_deductible: z.boolean().optional(),
    notes: z.string().nullable().optional(),
  }),
  handler: async (input) => {
    const expense = await createCoworkExpense(input as Record<string, unknown>)
    const label = expense.engagement?.code ?? expense.project?.name ?? expense.account?.name ?? 'general'
    void recordCoworkWrite({
      action: 'create', entity: 'expense', entityId: expense.id,
      entityLabel: `${expense.currency} ${expense.amount} ${expense.category}`,
      engagementId: expense.engagement?.id ?? null,
      summary: `Logged ${expense.currency} ${expense.amount.toFixed(2)} ${expense.category} on ${label} (${expense.billable ? 'billable' : 'non-billable'})`,
      payload: input as Record<string, unknown>,
    })
    return expense
  },
})

export const listExpensesTool = defineTool({
  name: 'list_expenses',
  description: 'List expenses with a summary (totals, by Books account, by engagement). Filter by engagement (code or uuid), project, account, Books account code (ledger_account_code), billable, billed, or unbilled_only.',
  inputSchema: z.object({
    engagement_id: engagementRef.optional(),
    project_id: z.string().optional(),
    account_id: z.string().optional(),
    ledger_account_code: z.string().regex(/^[0-9]{4}$/).optional().describe('Books nominal account code, e.g. 6100.'),
    category: z.enum(['travel', 'software', 'equipment', 'meals', 'subscriptions', 'other']).optional().describe('Deprecated: use ledger_account_code.'),
    billable: z.boolean().optional(),
    billed: z.boolean().optional(),
    unbilled_only: z.boolean().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    limit: z.number().int().positive().max(500).optional(),
  }),
  handler: async (input) =>
    listCoworkExpenses({
      engagementRef: input.engagement_id,
      projectId: input.project_id,
      accountId: input.account_id,
      category: input.ledger_account_code ?? input.category,
      billable: input.unbilled_only ? true : input.billable,
      billed: input.unbilled_only ? false : input.billed,
      from: input.from,
      to: input.to,
      limit: input.limit,
    }),
})

export const billExpensesTool = defineTool({
  name: 'bill_expenses',
  description: 'Put unbilled billable expenses onto a draft or sent invoice as line items and mark them billed. Pass expense_ids, or an engagement (code or uuid) to bill every unbilled billable expense on it.',
  inputSchema: z.object({
    expense_ids: z.array(z.string()).optional(),
    engagement: engagementRef.optional(),
    invoice_id: z.string().min(1),
  }),
  handler: async (input) => {
    let ids = input.expense_ids ?? []
    if (!ids.length && input.engagement) {
      const eng = await getEngagementRow(input.engagement)
      const unbilled = await unbilledExpensesFor({ engagement_id: eng.id })
      ids = unbilled.expenses.map((e) => e.id)
    }
    const result = await billCoworkExpenses({ expense_ids: ids, invoice_id: input.invoice_id })
    const total = result.expenses.reduce((s, e) => s + e.amount, 0)
    void recordCoworkWrite({
      action: 'update', entity: 'expense', entityId: result.invoice.id, entityLabel: result.invoice.invoice_number,
      engagementId: (result.invoice as { engagement?: { id: string } | null }).engagement?.id ?? null,
      summary: `Billed ${result.expenses.length} expense${result.expenses.length === 1 ? '' : 's'} (${result.invoice.currency} ${total.toFixed(2)}) onto ${result.invoice.invoice_number}`,
      payload: { billed_via: 'bill', expense_ids: ids, invoice_id: input.invoice_id },
    })
    return result
  },
})

function definedOnly<T extends Record<string, unknown>>(input: T) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
}

// `medium` is still accepted from older prompts and stored as `normal`.
const taskPriority = z.enum(['low', 'normal', 'medium', 'high', 'urgent'])

export const createProjectTool = defineTool({
  name: 'create_project',
  description:
    'Create a project in a workstream (slug). plan defaults to true and runs the AI planner, which needs a brief and builds a generic phase/milestone/task template. Pass plan:false for a bare project and add phases, milestones and tasks yourself. Optional engagement_id is linked before any planning, and the project then takes the engagement’s end client. Leave it out for a standalone project (an internal build). Rates and hours are set on the engagement, never the project.',
  inputSchema: z.object({
    name: z.string().min(1),
    workstream: z.string().min(1),
    brief: z.string().optional(),
    plan: z.boolean().optional(),
    description: z.string().optional(),
    status: projectStatus.optional(),
    start_date: isoDate.optional(),
    end_date: isoDate.optional(),
    tier: z.string().optional(),
    account_id: z.string().uuid().optional(),
    account_name: z.string().optional(),
    engagement_id: z.string().uuid().optional(),
  }),
  handler: async (input) => createCoworkProject(definedOnly(input)),
})

export const createProjectPhaseTool = defineTool({
  name: 'create_project_phase',
  description:
    'Add a phase to a project. Appends after the last phase unless sort_order is given.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    sort_order: z.number().int().optional(),
    start_date: isoDate.optional(),
    end_date: isoDate.optional(),
  }),
  handler: async ({ project_id, ...rest }) => createProjectPhase(project_id, definedOnly(rest)),
})

export const updateProjectPhaseTool = defineTool({
  name: 'update_project_phase',
  description:
    'Patch one project phase: name, description, sort_order, start_date, end_date. Use get_project to find phase ids.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    phase_id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    sort_order: z.number().int().optional(),
    start_date: isoDate.nullable().optional(),
    end_date: isoDate.nullable().optional(),
  }),
  handler: async ({ project_id, phase_id, ...rest }) =>
    updateProjectPhase(project_id, phase_id, definedOnly(rest)),
})

export const deleteProjectPhaseTool = defineTool({
  name: 'delete_project_phase',
  description:
    'Permanently delete a project phase. Its tasks stay on the project with no phase. Logged to the activity log with the deleted row.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    phase_id: z.string().min(1),
  }),
  handler: async ({ project_id, phase_id }) => deleteProjectPhase(project_id, phase_id),
})

export const createProjectMilestoneTool = defineTool({
  name: 'create_project_milestone',
  description: 'Add a milestone to a project.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    name: z.string().min(1),
    date: isoDate,
    description: z.string().optional(),
    completed: z.boolean().optional(),
  }),
  handler: async ({ project_id, ...rest }) => createProjectMilestone(project_id, definedOnly(rest)),
})

export const deleteProjectMilestoneTool = defineTool({
  name: 'delete_project_milestone',
  description:
    'Permanently delete a project milestone. Logged to the activity log with the deleted row.',
  inputSchema: z.object({
    project_id: z.string().min(1),
    milestone_id: z.string().min(1),
  }),
  handler: async ({ project_id, milestone_id }) => deleteProjectMilestone(project_id, milestone_id),
})

export const listTasksTool = defineTool({
  name: 'list_tasks',
  description:
    'List tasks (the same ones /tasks and My Work show). Open tasks only unless status or include_closed is given. Filters: project_id, engagement_id, status (backlog|in_progress|review|done|cancelled), priority (low|normal|high|urgent), due (today|overdue|this_week|all).',
  inputSchema: z.object({
    project_id: z.string().uuid().optional(),
    engagement_id: z.string().uuid().optional(),
    status: engagementTaskStatus.optional(),
    priority: taskPriority.optional(),
    due: z.enum(['today', 'overdue', 'this_week', 'all']).optional(),
    include_closed: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  handler: async (input) =>
    listCoworkTasks({
      projectId: input.project_id ?? null,
      engagementId: input.engagement_id ?? null,
      status: (input.status as EngagementTaskStatus | undefined) ?? null,
      priority: input.priority ? parseTaskPriority(input.priority) : null,
      due: input.due,
      includeClosed: input.include_closed,
      limit: input.limit,
    }),
})

export const createTaskTool = defineTool({
  name: 'create_task',
  description:
    'Create a task. Needs project_id (preferred, use list_projects), engagement_id, or a CRM link (account_id / contact_id); the engagement is taken from the project. Assigned to Rob unless assignee_person_id is given. status backlog|in_progress|review|done (default backlog), priority low|normal|high|urgent (default normal). For a follow-up reminder ("chase Lee in 2 weeks") link contact_id/account_id and set remind_at (ISO with offset, e.g. 09:00 Europe/London): a browser notification, bell notice and email fire at that time. estimate_minutes (how long it takes) sizes its slot in Rob\'s day plan.',
  inputSchema: z.object({
    title: z.string().min(1),
    project_id: z.string().uuid().optional(),
    engagement_id: z.string().uuid().optional(),
    account_id: z.string().uuid().optional(),
    contact_id: z.string().uuid().optional(),
    description: z.string().optional(),
    status: engagementTaskStatus.optional(),
    priority: taskPriority.optional(),
    due_date: isoDate.optional(),
    remind_at: z.string().datetime({ offset: true }).optional(),
    estimate_minutes: z.number().int().min(1).max(960).optional(),
    labels: z.array(z.string()).optional(),
    assignee_person_id: z.string().uuid().optional(),
  }),
  handler: async (input) => {
    const task = await createCoworkTask(definedOnly(input))
    void recordCoworkWrite({
      action: 'create',
      entity: 'task',
      entityId: task.id,
      entityLabel: task.title,
      summary: `Created task "${task.title}"${task.project ? ` in ${task.project.name}` : ''}`,
      payload: input,
    })
    return task
  },
})

export const updateTaskTool = defineTool({
  name: 'update_task',
  description:
    'Patch a task. Any of: title, description, status (backlog|in_progress|review|done|cancelled; done stamps completed_at), priority (low|normal|high|urgent), due_date, remind_at (snooze or set a follow-up reminder; null clears), estimate_minutes (how long it takes, for the day plan; null clears), labels, project_id (also moves it to that project\'s engagement), engagement_id, account_id, contact_id, assignee_person_id. null clears a nullable field.',
  inputSchema: z.object({
    id: z.string().min(1),
    title: z.string().optional(),
    description: z.string().nullable().optional(),
    status: engagementTaskStatus.optional(),
    priority: taskPriority.optional(),
    due_date: isoDate.nullable().optional(),
    remind_at: z.string().datetime({ offset: true }).nullable().optional(),
    estimate_minutes: z.number().int().min(1).max(960).nullable().optional(),
    labels: z.array(z.string()).optional(),
    project_id: z.string().uuid().nullable().optional(),
    engagement_id: z.string().uuid().nullable().optional(),
    account_id: z.string().uuid().nullable().optional(),
    contact_id: z.string().uuid().nullable().optional(),
    assignee_person_id: z.string().uuid().nullable().optional(),
  }),
  handler: async ({ id, ...rest }) => {
    const body = definedOnly(rest)
    const task = await updateCoworkTask(id, body)
    void recordCoworkWrite({
      action: 'update',
      entity: 'task',
      entityId: task.id,
      entityLabel: task.title,
      summary: `Updated task "${task.title}" (${Object.keys(body).join(', ')})`,
      payload: body,
    })
    return task
  },
})

export const updateContactTool = defineTool({
  name: 'update_contact',
  description:
    'Patch a CRM contact. Supply the id plus only the fields to change: name, company, email, phone, role, status (lead|active|inactive|archived), notes, account_id, workstream (slug), address_line1, address_line2, city, postcode, country, channel, website, tags, do_not_email, do_not_call. null clears a field. do_not_email removes the contact from outreach audiences; do_not_call keeps them off the call queue.',
  inputSchema: z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    company: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    status: z.enum(['lead', 'active', 'inactive', 'archived']).optional(),
    notes: z.string().nullable().optional(),
    account_id: z.string().uuid().nullable().optional(),
    workstream: z.string().nullable().optional(),
    address_line1: z.string().nullable().optional(),
    address_line2: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    postcode: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    channel: z.string().nullable().optional(),
    website: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    do_not_email: z.boolean().optional(),
    do_not_call: z.boolean().optional(),
  }),
  handler: async ({ id, ...rest }) => {
    const before = rest.phone !== undefined ? await contactCtps(id) : null
    const contact = await updateCoworkContact(id, definedOnly(rest))
    // A new number was nulled to unscreened by trg_contacts_phone_change_resets_ctps;
    // screen it now rather than waiting for the nightly run.
    if (before && contact.phone && contact.phone !== before.phone) {
      await screenContacts(supabaseService, [id], 'mcp').catch(() => null)
      return { ...contact, ctps: await contactCtps(id).then((c) => c.ctps) }
    }
    return contact
  },
})

/** A contact's phone and CTPS result: { registered, checked_at }, or null when unscreened. */
async function contactCtps(id: string) {
  const { data, error } = await supabaseService
    .from('contacts')
    .select('phone, ctps_registered, ctps_checked_at')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { phone: string | null; ctps_registered: boolean | null; ctps_checked_at: string | null } | null
  return {
    phone: row?.phone ?? null,
    ctps: row?.ctps_checked_at && row.ctps_registered !== null
      ? { registered: row.ctps_registered, checked_at: row.ctps_checked_at }
      : null,
  }
}

export const createContactTool = defineTool({
  name: 'create_contact',
  description:
    'Create a prospect contact (the thing outreach campaigns and the sales call queue run on; accounts are a different, billing-level object). Duplicate-safe: a case-insensitive email match, or a (company, normalised phone) match, returns the existing row (existing:true) and creates nothing. For a sales-list prospect (tags starting with a sales scope prefix such as "Engineer OS" or "MVP Cricket") the phone is CTPS/TPS screened immediately via Data Soap so the contact becomes callable without a manual CSV; the result is returned as ctps: { registered, checked_at } or ctps: null if screening was not possible (it will be picked up by the nightly screen). Contacts without a sales tag (e.g. consulting clients) are never screened and never appear on the call queue. Fields: name (required), company, email, email_greeting, phone, role, website, city, postcode, country, channel, sub_trade, size_signal, status (lead|active|inactive|archived, default lead), notes, tags (string[]), workstream (slug, resolved like create_account), account_name (optional; linked via find-or-create account by case-insensitive name).',
  inputSchema: z.object({
    name: z.string().min(1),
    company: z.string().nullable().optional(),
    email: z.string().email().nullable().optional(),
    email_greeting: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    website: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    postcode: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    channel: z.string().nullable().optional(),
    sub_trade: z.string().nullable().optional(),
    size_signal: z.string().nullable().optional(),
    status: z.enum(['lead', 'active', 'inactive', 'archived']).optional(),
    notes: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    workstream: z.string().nullable().optional().describe('workstream slug'),
    account_name: z.string().nullable().optional(),
  }),
  handler: async (input) => {
    const result = await createProspectContact(definedOnly(input))
    const id = result.contact.id
    if (!result.existing && result.contact.phone) {
      // Never fail the create over screening: unscreened stays uncallable and
      // the nightly ctps-screen cron retries it.
      await screenContacts(supabaseService, [id], 'mcp').catch(() => null)
    }
    const { ctps } = await contactCtps(id)
    return { id, existing: result.existing, ctps, contact: result.contact }
  },
})

export const updateCalendarEventTool = defineTool({
  name: 'update_calendar_event',
  description:
    'Patch a calendar event: title, start_at, end_at (ISO datetimes; end_at must not be before start_at), all_day, location, description, colour, workstream (slug), contact_id, project_id, engagement_id (uuids, must exist; null unlinks). Linking engagement_id counts the event as a meeting held on that engagement. Refused (409) on read-only events pulled from a feed or a secondary Google/Microsoft calendar. Re-pushes to Google when the event is synced there.',
  inputSchema: z.object({
    id: z.string().min(1),
    title: z.string().optional(),
    start_at: z.string().optional(),
    end_at: z.string().optional(),
    all_day: z.boolean().optional(),
    location: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    colour: z.string().nullable().optional(),
    workstream: z.string().nullable().optional(),
    contact_id: z.string().uuid().nullable().optional(),
    project_id: z.string().uuid().nullable().optional(),
    engagement_id: z.string().uuid().nullable().optional(),
  }),
  handler: async ({ id, ...rest }) => updateCoworkCalendarEvent(id, definedOnly(rest)),
})

export const updateEnquiryTool = defineTool({
  name: 'update_enquiry',
  description:
    'Triage an enquiry: status (new|reviewed|converted|received|under_review|quoted|closed), internal_notes (replaces the notes; stamps who/when), converted_contact_id (an existing contact uuid, or null). The client\'s submitted answers cannot be changed.',
  inputSchema: z.object({
    id: z.string().min(1),
    status: z.enum(['new', 'reviewed', 'converted', 'received', 'under_review', 'quoted', 'closed']).optional(),
    internal_notes: z.string().nullable().optional(),
    converted_contact_id: z.string().uuid().nullable().optional(),
  }),
  handler: async ({ id, ...rest }) => updateCoworkEnquiry(id, definedOnly(rest)),
})

export const updateSettingsTool = defineTool({
  name: 'update_settings',
  description:
    'Patch the company settings that print on invoices and emails: company_name, address_line1, address_line2, city, postcode, country, company_email, company_number, email_signature, vat_registered, vat_number, default_payment_terms_days (0–365). Bank and payment details (bank name, account name, sort code, account number, IBAN, BIC/SWIFT, payment terms text) are NOT accepted — they can only be changed on the Settings page, and a request naming any of them is refused (400) with nothing written.',
  inputSchema: z.object({
    company_name: z.string().optional(),
    address_line1: z.string().nullable().optional(),
    address_line2: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    postcode: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    company_email: z.string().nullable().optional(),
    company_number: z.string().nullable().optional(),
    email_signature: z.string().nullable().optional(),
    vat_registered: z.boolean().optional(),
    vat_number: z.string().nullable().optional(),
    default_payment_terms_days: z.number().int().min(0).max(365).optional(),
  }),
  handler: async (input) => updateCoworkSettings(definedOnly(input)),
})

export const deleteTimeEntryTool = defineTool({
  name: 'delete_time_entry',
  description:
    'PERMANENTLY delete a time entry (logged to the activity log with the deleted row). Refused (409) when the entry is billed — release it from its invoice first. To fix a wrong entry prefer update_time_entry.',
  inputSchema: z.object({ id: z.string().min(1) }),
  handler: async ({ id }) => {
    const entry = await deleteCoworkTimeEntry(id)
    const label = entry.engagement?.code ?? entry.project?.name ?? entry.account?.name ?? 'general'
    void recordCoworkWrite({
      action: 'delete', entity: 'time_entry', entityId: entry.id, entityLabel: `${entry.hours}h on ${label}`,
      engagementId: entry.engagement?.id ?? null,
      summary: `Deleted time entry — ${entry.hours}h on ${label} from ${entry.entry_date}`,
      payload: entry,
    })
    return { deleted: true, entry }
  },
})

const paymentMethod = z.enum(['bank_transfer', 'stripe', 'card', 'cash', 'cheque', 'other'])

export const updateInvoicePaymentTool = defineTool({
  name: 'update_invoice_payment',
  description:
    'Correct a recorded invoice payment: paid_on (YYYY-MM-DD, not in the future), amount (> 0, and the payments together may not exceed the invoice total), method, reference, notes. The invoice status and paid date are re-derived from the ledger afterwards. Payment ids come from GET /api/cowork/invoices/{id}/payments.',
  inputSchema: z.object({
    invoice_id: z.string().min(1),
    payment_id: z.string().min(1),
    paid_on: isoDate.optional(),
    amount: z.number().positive().optional(),
    method: paymentMethod.nullable().optional(),
    reference: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  }),
  handler: async ({ invoice_id, payment_id, ...rest }) => {
    const body = definedOnly(rest)
    const { payment, invoice, before, priorStatus } = await updateCoworkPayment(invoice_id, payment_id, body)
    void recordCoworkWrite({
      action: 'update', entity: 'invoice_payment', entityId: payment.id, entityLabel: invoice.invoice_number,
      engagementId: invoice.engagement?.id ?? null,
      summary: `Corrected a payment on ${invoice.invoice_number} — now ${formatMoney(payment.amount, invoice.currency)} on ${payment.paid_on} (${Object.keys(before).join(', ')})${invoice.status !== priorStatus ? `; invoice now ${invoice.status} (was ${priorStatus})` : ''}`,
      before, payload: body,
    })
    return { payment, invoice }
  },
})

export const deleteInvoicePaymentTool = defineTool({
  name: 'delete_invoice_payment',
  description:
    'PERMANENTLY delete a recorded invoice payment (logged with the deleted row). The invoice status and paid date are re-derived, so a paid invoice drops back to sent/overdue/part_paid.',
  inputSchema: z.object({ invoice_id: z.string().min(1), payment_id: z.string().min(1) }),
  handler: async ({ invoice_id, payment_id }) => {
    const { payment, invoice, priorStatus } = await deleteCoworkPayment(invoice_id, payment_id)
    void recordCoworkWrite({
      action: 'delete', entity: 'invoice_payment', entityId: payment.id, entityLabel: invoice.invoice_number,
      engagementId: invoice.engagement?.id ?? null,
      summary: `Deleted a ${formatMoney(payment.amount, invoice.currency)} payment dated ${payment.paid_on} from ${invoice.invoice_number}${invoice.status !== priorStatus ? `; invoice now ${invoice.status} (was ${priorStatus})` : ''}`,
      payload: payment,
    })
    return { deleted: true, invoice }
  },
})

export const updateInvoiceTool = defineTool({
  name: 'update_invoice',
  description:
    'Relink an existing invoice or move its due date. invoice is the invoice number (e.g. INV-0042) or uuid. Send only what changes: engagement (code like QOLA-UKEU-26, or uuid; null unlinks), the account as account_id (uuid; null unlinks) or account_name (exact sales account name, case-insensitive), due_date (YYYY-MM-DD). If you set an engagement, give no account, and the invoice has none, the account defaults to the engagement\'s billed-via account, else its end client (same rule as raise_invoice). Works on any status, paid included: status and payments are never touched, and Books reports pick up the new links straight away. Changing the account re-snapshots the bill-to name and address, so on a sent or paid invoice the PDF and client page then show the new account. Returns the invoice plus warnings: account not matching the engagement, bill-to rewritten on an issued invoice, or billed time/expenses left on another engagement (they are not moved). Use mark_invoice_paid for status and update_invoice_payment for payments.',
  inputSchema: z.object({
    invoice: z.string().min(1).describe('invoice number (e.g. INV-0042) or uuid'),
    engagement: engagementRef.nullable().optional().describe('engagement code (e.g. QOLA-UKEU-26) or uuid; null unlinks'),
    account_id: z.string().uuid().nullable().optional().describe('account uuid; null unlinks. Not with account_name'),
    account_name: z.string().min(1).optional().describe('exact sales account name instead of account_id'),
    due_date: isoDate.optional(),
  }),
  handler: async ({ invoice: ref, ...changes }) => {
    const { invoice, before, changed, warnings, accountDefaulted } = await relinkCoworkInvoice(ref, changes)
    if (changed.length > 0) {
      void recordCoworkWrite({
        action: 'update', entity: 'invoice', entityId: invoice.id, entityLabel: invoice.invoice_number,
        engagementId: invoice.engagement?.id ?? null,
        summary: `Updated invoice ${invoice.invoice_number} (${changed.join(', ')})${invoice.engagement ? `, engagement ${invoice.engagement.code ?? invoice.engagement.name}` : ''}${invoice.account ? `, account ${invoice.account.name}` : ''}`,
        before, payload: changes as Record<string, unknown>,
      })
    }
    return {
      invoice,
      changed,
      before,
      unchanged: changed.length === 0,
      account_defaulted_from_engagement: accountDefaulted,
      warnings,
    }
  },
})

export const deleteInvoiceTool = defineTool({
  name: 'delete_invoice',
  description:
    'Delete an invoice. This is a SOFT delete (hidden from every list, recoverable from the database) and releases any billed time entries and expenses back to unbilled. Refused (409) when the invoice has any payment recorded or is paid/part_paid — delete the payments first, or set status cancelled instead.',
  inputSchema: z.object({ id: z.string().min(1) }),
  handler: async ({ id }) => {
    const { invoice, released } = await deleteCoworkInvoice(id)
    const releasedNote = [
      released.time_entries ? `${released.time_entries} time entr${released.time_entries === 1 ? 'y' : 'ies'}` : null,
      released.expenses ? `${released.expenses} expense${released.expenses === 1 ? '' : 's'}` : null,
    ].filter(Boolean)
    void recordCoworkWrite({
      action: 'delete', entity: 'invoice', entityId: invoice.id, entityLabel: invoice.invoice_number,
      engagementId: invoice.engagement?.id ?? null,
      summary: `Deleted ${invoice.status} invoice ${invoice.invoice_number}${invoice.account ? `, ${invoice.account.name}` : ''} (soft delete${releasedNote.length ? `; released ${releasedNote.join(' and ')} back to unbilled` : ''})`,
      payload: { ...invoice, released },
    })
    return { deleted: true, soft: true, invoice_number: invoice.invoice_number, released }
  },
})

// ── Quotes ────────────────────────────────────────────────────────────────────

const quoteRef = z.string().min(1).describe('quote number (e.g. QT-0007) or uuid')
const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as unknown as [T, ...T[]])

const quoteItem = z.object({
  title: z.string().min(1).describe('short name of the piece of work, e.g. "Quotes". Becomes the line item description and the scope phase'),
  description: z.string().min(1).describe('the client-facing description of this piece of work: what the client gets, one to three sentences. Shown in the quote body and PDF'),
  price: z.number().min(0).describe('unit price in GBP ex VAT; 0 allowed (included at no charge)'),
  qty: z.number().positive().optional().describe('default 1'),
  deliverables: z.array(z.string()).optional().describe('optional bullet list of deliverables'),
  duration: z.string().optional().describe('optional, e.g. "2 weeks"; default "TBC"'),
  estimated_hours: z.number().min(0).optional(),
  optional: z.boolean().optional().describe('true = the client can switch this item off on the proposal page. Default false (required)'),
  default_selected: z.boolean().optional().describe('only when optional: whether it starts switched on. Default true'),
  detail: z.string().max(1000).optional().describe('client-facing card text on the proposal page; overrides description there'),
  billing: z.enum(['monthly']).optional().describe('monthly = billed every month on a retainer once the client accepts (they then set up GoCardless Direct Debit). Omit for one-off'),
})
const quoteLineItem = z.object({
  id: z.string().optional().describe('keep the existing id when replacing line items, so scope links and proposal selections survive'),
  description: z.string().min(1),
  qty: z.number().positive(),
  unit_price: z.number().min(0).describe('GBP ex VAT; 0 allowed'),
  type: enumOf(QUOTE_LINE_ITEM_TYPES).optional().describe('default fixed'),
  optional: z.boolean().optional().describe('true = the client can switch this item off on the proposal page. Default false (required)'),
  default_selected: z.boolean().optional().describe('only when optional: whether it starts switched on. Default true'),
  detail: z.string().max(1000).optional().describe('client-facing card text on the proposal page; falls back to the linked scope description'),
  billing: z.enum(['monthly']).optional().describe('monthly = billed every month on a retainer once the client accepts (they then set up GoCardless Direct Debit). Omit for one-off'),
  package_id: z.string().uuid().optional().describe('the monthly package this line came from; keep it when replacing line items'),
})
const quoteScopeEntry = z.object({
  phase: z.string().min(1),
  description: z.string().min(1).describe('client-facing description of this phase'),
  deliverables: z.array(z.string()).optional(),
  duration: z.string().optional().describe('default "TBC"'),
  estimated_hours: z.number().min(0).optional(),
  line_item_id: z.string().optional().describe('id of the line item this phase describes; joins them on the proposal page'),
})

const quoteItemFields = {
  items: z.array(quoteItem).min(1).optional().describe('CONVENIENCE: one row per piece of work; fills both line_items (priced rows) and scope (described rows) in order. Do not combine with line_items or scope'),
  line_items: z.array(quoteLineItem).min(1).optional().describe('priced rows only, when you want the priced rows to differ from the scope. Not with items'),
  scope: z.array(quoteScopeEntry).optional().describe('descriptive scope rows shown in the quote body and PDF. Not with items'),
}

export const listQuotesTool = defineTool({
  name: 'list_quotes',
  description: 'List quotes, newest first (issue_date, then created). Filter by status and/or account (exact name). Excludes soft-deleted quotes. Returns totals and line_item_count but not the line items or scope; use get_quote for those. Each quote also carries public_url (its client proposal page, null when not published), view_count and last_viewed_at.',
  inputSchema: z.object({
    status: enumOf(QUOTE_STATUSES).optional(),
    account_name: z.string().optional().describe('exact (case-insensitive) sales account name'),
    limit: z.number().int().min(1).max(200).optional().describe('default 50, max 200'),
  }),
  handler: async (input) => listCoworkQuotes({ status: input.status, accountName: input.account_name, limit: input.limit }),
})

export const getQuoteTool = defineTool({
  name: 'get_quote',
  description: 'Get one quote in full by quote number (e.g. QT-0007, case-insensitive) or uuid: account, contact, workstream, priced line items with line totals (and optional / default_selected / detail for the proposal page), the described scope, subtotal / VAT / total, status, the OS link, notes (CLIENT-FACING) and internal_notes (never shown to the client), plus the client proposal page: public_url, published_at, view_count, last_viewed_at and acceptance (signer, date, selected item titles, total, manual true when recorded in the OS) or null. Soft-deleted quotes are not found.',
  inputSchema: z.object({ quote: quoteRef }),
  handler: async ({ quote }) => getCoworkQuoteDetail(quote),
})

export const publishQuoteTool = defineTool({
  name: 'publish_quote',
  description:
    'Publish a quote as its interactive client proposal page (the client picks optional features, sees the total and accepts online) and return { published: true, public_url }. Runs the same completeness check as the OS Publish button: account or contact, at least one item priced above zero, valid_until set and not past, no TBC or TODO in item titles or client descriptions, and a summary. When it fails nothing changes and you get { published: false, failures: [...] } in plain English: fix those with update_quote and try again. Does not change the status: a published draft stays a draft until it is sent (emailed from the OS, or update_quote status sent once you have shared the link). Already published: returns the same link (already_published: true). regenerate: true swaps in a new link and the old one stops working at once. This does NOT email the client; share public_url yourself or send from the OS.',
  inputSchema: z.object({
    quote: quoteRef,
    regenerate: z.boolean().optional().describe('true = issue a new link; the current link dies immediately'),
  }),
  handler: async ({ quote: ref, regenerate }) => {
    const result = await publishCoworkQuote(ref, regenerate === true)
    if (result.published && !result.already_published) {
      void recordCoworkWrite({
        action: 'update', entity: 'quote', entityId: null, entityLabel: result.quote_number,
        summary: `${regenerate ? 'Regenerated the client page link for' : 'Published'} quote ${result.quote_number}`,
        payload: { quote: ref, regenerate: regenerate === true },
      })
    }
    return result
  },
})

export const revokeQuoteLinkTool = defineTool({
  name: 'revoke_quote_link',
  description:
    'Revoke a quote\'s client proposal link (quote number or uuid). The page then shows "This link is no longer active", exactly like any unknown link. The quote itself, its status and any acceptance are unchanged; publish_quote issues a fresh link later. Returns { revoked: false } when it had no link.',
  inputSchema: z.object({ quote: quoteRef }),
  handler: async ({ quote: ref }) => {
    const result = await revokeCoworkQuoteLink(ref)
    if (result.revoked) {
      void recordCoworkWrite({
        action: 'update', entity: 'quote', entityId: null, entityLabel: result.quote_number,
        summary: `Revoked the client page link for quote ${result.quote_number}`,
        payload: { quote: ref },
      })
    }
    return result
  },
})

export const createQuoteTool = defineTool({
  name: 'create_quote',
  description:
    'Create a quote (draft by default, or review). A quote has two parallel lists: line_items are the priced rows ({description, qty, unit_price, type}) and scope is the described work shown in the quote body and PDF ({phase, description, deliverables, duration}). Easiest: pass items, one row per piece of work with a title, a client-facing description and a price; it fills both lists in order. Pass line_items and/or scope directly only when they need to differ; never with items. At least one priced row is required. account_name / contact_name must match existing records exactly (never creates an account); a contact alone defaults the account. Amounts are GBP ex VAT; vat_rate defaults to 20. A quote cannot be created as sent, accepted or converted.',
  inputSchema: z.object({
    title: z.string().min(1).describe('quote title, e.g. "JobLogic replacement"'),
    account_name: z.string().optional().describe('exact (case-insensitive) existing sales account name'),
    contact_name: z.string().optional().describe('exact (case-insensitive) existing contact name'),
    workstream: z.string().optional().describe('workstream slug: brand-sales, ecommerce, app-dev, mvp-cricket, consulting'),
    project_id: z.string().uuid().optional(),
    engagement: z.string().optional().describe('engagement code (e.g. ADDSH-SEO-27) or uuid. Left blank, a project under an engagement fills it. An accepted quote\'s retainer links to it'),
    summary: z.string().optional().describe('intro paragraph shown above the scope'),
    ...quoteItemFields,
    pricing_type: enumOf(QUOTE_PRICING_TYPES).optional().describe('default fixed'),
    vat_rate: z.number().min(0).optional().describe('percent, default 20'),
    issue_date: isoDate.optional().describe('default today'),
    valid_until: isoDate.optional(),
    payment_terms: z.string().optional().describe('omit for the default 50% deposit / 50% on completion wording'),
    notes: z.string().optional().describe('CLIENT-FACING: shown as "Good to know" on the proposal page and PDF, one point per line. Private remarks go in internal_notes'),
    internal_notes: z.string().optional().describe('INTERNAL ONLY: never shown to the client (budget feasibility, margin, anything private)'),
    estimated_timeline: z.string().optional(),
    status: z.enum(QUOTE_CREATE_STATUSES).optional().describe('draft (default) or review'),
  }),
  handler: async (input) => {
    const { quote } = await createCoworkQuote(input as Record<string, unknown>)
    void recordCoworkWrite({
      action: 'create', entity: 'quote', entityId: quote.id, entityLabel: quote.quote_number,
      summary: quoteCreatedSummary(quote),
      payload: input as Record<string, unknown>,
    })
    return quote
  },
})

export const updateQuoteTool = defineTool({
  name: 'update_quote',
  description:
    'Update a quote by number (QT-0007) or uuid. Send only the fields to change. items REPLACES both line_items and scope in full (same shape as create_quote); line_items or scope alone replace just that list. null clears account_name, contact_name, workstream, project_id, engagement, valid_until, summary, notes, internal_notes, estimated_timeline. The public link, published_at and view counts cannot be set here: use publish_quote and revoke_quote_link. status can move to any value except converted (conversion happens only from the quote page in the OS); moving to sent stamps sent_at. A converted quote (status converted, or linked to an invoice) is LOCKED: only notes and internal_notes may change, anything else is a 409.',
  inputSchema: z.object({
    quote: quoteRef,
    title: z.string().min(1).optional(),
    account_name: z.string().nullable().optional().describe('exact existing sales account name; null clears'),
    contact_name: z.string().nullable().optional().describe('exact existing contact name; null clears'),
    workstream: z.string().nullable().optional().describe('workstream slug; null clears'),
    project_id: z.string().uuid().nullable().optional(),
    engagement: z.string().nullable().optional().describe('engagement code or uuid; null clears'),
    summary: z.string().nullable().optional(),
    ...quoteItemFields,
    pricing_type: enumOf(QUOTE_PRICING_TYPES).optional(),
    vat_rate: z.number().min(0).optional(),
    issue_date: isoDate.optional(),
    valid_until: isoDate.nullable().optional(),
    payment_terms: z.string().min(1).optional(),
    notes: z.string().nullable().optional().describe('CLIENT-FACING: shown on the proposal page and PDF; null clears'),
    internal_notes: z.string().nullable().optional().describe('INTERNAL ONLY: never shown to the client; null clears'),
    estimated_timeline: z.string().nullable().optional(),
    status: enumOf(QUOTE_UPDATE_STATUSES).optional().describe('moving to accepted records a manual acceptance (default selection, the contact as signer)'),
  }),
  handler: async ({ quote: ref, ...changes }) => {
    const { quote, before, changed } = await updateCoworkQuote(ref, changes as Record<string, unknown>)
    if (changed.length > 0) {
      void recordCoworkWrite({
        action: 'update', entity: 'quote', entityId: quote.id, entityLabel: quote.quote_number,
        summary: quoteUpdatedSummary(quote, before, changed),
        before, payload: changes as Record<string, unknown>,
      })
    }
    return quote
  },
})

export const deleteQuoteTool = defineTool({
  name: 'delete_quote',
  description:
    'Delete a quote by number (QT-0007) or uuid. This is a SOFT delete: the quote disappears from every list and page but stays in the database. Refused (409) when the quote is accepted or converted, or linked to an invoice; set its status to declined or expired instead. An unknown or already-deleted quote is a 404.',
  inputSchema: z.object({ quote: quoteRef }),
  handler: async ({ quote: ref }) => {
    const { quote } = await deleteCoworkQuote(ref)
    void recordCoworkWrite({
      action: 'delete', entity: 'quote', entityId: quote.id, entityLabel: quote.quote_number,
      summary: quoteDeletedSummary(quote),
      payload: quote,
    })
    return { deleted: true, soft: true, quote_number: quote.quote_number }
  },
})

export const deleteEngagementDocumentTool = defineTool({
  name: 'delete_engagement_document',
  description:
    'PERMANENTLY delete an engagement document and its stored file (not recoverable; logged with the deleted row). The engagement takes its code (e.g. QOLA-UKEU-26) or uuid; document ids come from list_engagement_documents.',
  inputSchema: z.object({ engagement: engagementRef, document_id: z.string().min(1) }),
  handler: async ({ engagement: ref, document_id }) => {
    const { document, engagement } = await deleteEngagementDocument(ref, document_id)
    void recordCoworkWrite({
      action: 'delete', entity: 'engagement_document', entityId: document.id, entityLabel: document.file_name,
      engagementId: engagement.id,
      summary: `Deleted document "${document.title ?? document.file_name ?? document.id}" from ${engagement.name}`,
      payload: document,
    })
    return { deleted: true }
  },
})

export const deleteTouchpointTool = defineTool({
  name: 'delete_touchpoint',
  description:
    'PERMANENTLY delete a touchpoint (call/email/message/meeting/note log entry). Logged to the activity log with the deleted row.',
  inputSchema: z.object({ id: z.string().min(1) }),
  handler: async ({ id }) => {
    const touchpoint = await deleteCoworkTouchpoint(id)
    const target = touchpoint.engagement?.name ?? touchpoint.account?.name ?? touchpoint.contact?.name
    void recordCoworkWrite({
      action: 'delete', entity: 'touchpoint', entityId: touchpoint.id, entityLabel: touchpoint.subject,
      engagementId: touchpoint.engagement?.id ?? null,
      summary: `Deleted ${touchpoint.type} touchpoint "${touchpoint.subject}"${target ? ` (${target})` : ''}`,
      payload: touchpoint,
    })
    return { deleted: true }
  },
})

// ── Sales pipeline (owner-scoped; only contacts on the sales lists) ───────────

const salesOutcome = z.enum(OUTCOME_CODES as unknown as [string, ...string[]])
const salesStage = z.enum(PIPELINE_STAGES as unknown as [string, ...string[]])

async function assertSalesScope(contactId: string) {
  const { data, error } = await supabaseService.rpc('contact_in_sales_scope', { p_contact_id: contactId })
  if (error) throw new Error(error.message)
  if (data !== true) throw new Error('That contact is not on a sales list (Engineer OS / MVP Cricket tags).')
}

async function mcpOwnerId(): Promise<string> {
  const id = await getOwnerUserId(supabaseService)
  if (!id) throw new Error('Could not resolve the owner account.')
  return id
}

export const logCallOutcomeTool = defineTool({
  name: 'log_call_outcome',
  description:
    'Log a sales outcome on a contact (as Rob) and apply the stage rule: NA/VM/GK/CB move new to contacted; CB needs next_action_at; CONV moves to conversation; DEMO to demo_booked (with next_action_at it books a 30-minute calendar entry); TRIAL to trial; WON to customer; DQ and LOST need a reason (LOST sets recontact in 180 days). summary is required for CONV, DEMO, DQ and LOST. Only contacts on the sales lists.',
  inputSchema: z.object({
    contact_id: z.string().min(1),
    outcome_code: salesOutcome,
    summary: z.string().max(4000).optional(),
    next_action_at: z.string().datetime({ offset: true }).optional(),
    next_action_note: z.string().max(500).optional(),
    duration_seconds: z.number().int().min(0).max(21600).optional(),
    channel: z.enum(['call', 'email', 'demo', 'meeting', 'linkedin']).optional(),
    reason: z.string().max(1000).optional(),
  }),
  handler: async (input) => {
    await assertSalesScope(input.contact_id)
    const { data, error } = await supabaseService.rpc('log_sales_outcome', {
      p_contact_id: input.contact_id,
      p_outcome: input.outcome_code,
      p_summary: input.summary ?? null,
      p_channel: input.channel ?? 'call',
      p_next_action_at: input.next_action_at ?? null,
      p_next_action_note: input.next_action_note ?? null,
      p_duration_seconds: input.duration_seconds ?? null,
      p_reason: input.reason ?? null,
      p_logged_by: await mcpOwnerId(),
    })
    if (error) throw new Error(error.message)
    const result = data as { touchpoint_id: string; stage_before: string; stage_after: string }
    void recordCoworkWrite({
      action: 'create', entity: 'touchpoint', entityId: result.touchpoint_id, entityLabel: input.outcome_code,
      summary: `Logged ${input.outcome_code} on a sales contact (${result.stage_before} to ${result.stage_after})`,
      payload: input,
    })
    return result
  },
})

export const setPipelineStageTool = defineTool({
  name: 'set_pipeline_stage',
  description:
    'Move a sales contact to a pipeline stage (as Rob). reason is required for disqualified and lost. Stages: new, contacted, conversation, demo_booked, trial, customer, disqualified, lost.',
  inputSchema: z.object({
    contact_id: z.string().min(1),
    stage: salesStage,
    reason: z.string().max(1000).optional(),
  }),
  handler: async (input) => {
    await assertSalesScope(input.contact_id)
    const { data, error } = await supabaseService.rpc('set_pipeline_stage', {
      p_contact_id: input.contact_id,
      p_stage: input.stage,
      p_reason: input.reason ?? null,
      p_logged_by: await mcpOwnerId(),
    })
    if (error) throw new Error(error.message)
    const result = data as { stage_before: string; stage_after: string; changed: boolean }
    if (result.changed) {
      void recordCoworkWrite({
        action: 'update', entity: 'contact', entityId: input.contact_id, entityLabel: input.stage,
        summary: `Moved a sales contact from ${result.stage_before} to ${result.stage_after}`,
        payload: input,
      })
    }
    return result
  },
})

export const salesDashboardTool = defineTool({
  name: 'sales_dashboard',
  description:
    'Sales dashboard for this week and last week (Monday start, Europe/London): dials, conversations (CONV+DEMO+TRIAL+WON), demos booked, demos run, trials, won, lost; the stage funnel; and list health (new remaining, CTPS-clear, screened over 21 days ago, needs screening, last nightly CTPS screen run, Data Soap TPS credits left).',
  inputSchema: z.object({}),
  handler: async () => getSalesDashboard(supabaseService),
})

export const listQueueTool = defineTool({
  name: 'list_queue',
  description:
    "Today's sales call queue in order (callbacks due, warm follow-ups, trials, then CTPS-clear new/contacted). Pass user_id to see one user's queue (their own and unclaimed contacts); omit it for everything. Only CTPS-clear numbers appear.",
  inputSchema: z.object({
    user_id: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  handler: async ({ user_id, limit }) => {
    const rows = await getSalesQueue(supabaseService, { forUserId: user_id ?? null })
    return {
      count: rows.length,
      rows: rows.slice(0, limit ?? 50).map((r) => ({
        contact_id: r.id,
        bucket: r.bucket,
        company: r.company,
        name: r.name,
        role: r.role,
        phone: r.phone,
        sub_trade: r.sub_trade,
        city: r.city,
        size_signal: r.size_signal,
        stage: r.pipeline_stage,
        owner_user_id: r.owner_user_id,
        next_action_at: r.next_action_at,
        last_touch: r.lastTouch ? { subject: r.lastTouch.subject, outcome_code: r.lastTouch.outcome_code, occurred_at: r.lastTouch.occurred_at } : null,
        emails_sent: r.emailStats.sent,
        emails_opened: r.emailStats.opened,
      })),
    }
  },
})

/* ------------------------------------------------------------------ */
/* Information requests (RFI)                                          */
/* ------------------------------------------------------------------ */

export const listRfisTool = defineTool({
  name: 'list_rfis',
  description:
    'List information requests (client checklists for logos, photos, wording, logins), newest activity first, with status, link state and progress (required done of total, answered, need help). Filter by status, account_name (exact) or account_id. Never returns the client link: regenerate_rfi_link mints a new one if you need it.',
  inputSchema: z.object({
    status: z.enum(RFI_REQUEST_STATUSES).optional(),
    account_name: z.string().optional(),
    account_id: z.string().uuid().optional(),
    include_archived: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  handler: async (input) => listCoworkRfis(input),
})

export const getRfiTool = defineTool({
  name: 'get_rfi',
  description:
    'One information request by id: status, account, recipient, link state and expiry, progress, every item (key, section, label, type, enabled, required, answered) and the answers grouped by section. Use the item keys with update_rfi_items.',
  inputSchema: z.object({ id: z.string().uuid() }),
  handler: async ({ id }) => getCoworkRfi(id),
})

export const createRfiTool = defineTool({
  name: 'create_rfi',
  description:
    'Create an information request for an account (account_id or exact account_name), or with no account for a first contact (client_name, the business name; link the account later in the OS), from a preset (new_website is the default; website_rebuild; minimal_quick_start). overrides switch library items by key ({key, enabled?, required?, label?, help_text?}); custom_items add questions to a section ({section_key, label, type, help_text?, options?, show_if?, required?}). By default it also creates the client link and returns link_url ONCE: share it or store it now, later reads never include it. create_link: false leaves a draft. Also returns whatsapp_url, a wa.me link with the message ready (to recipient_phone when given); Rob presses send in WhatsApp. Does not email the client. Reminders default on.',
  inputSchema: coworkCreateRfiSchema,
  handler: async (input) => {
    const result = await createCoworkRfi(input)
    void recordCoworkWrite({
      action: 'create', entity: 'rfi', entityId: result.id, entityLabel: result.title,
      summary: `Created information request "${result.title}"${result.link_url ? ' and its client link' : ''}`,
      payload: { ...input },
    })
    return result
  },
})

export const updateRfiItemsTool = defineTool({
  name: 'update_rfi_items',
  description:
    'Change the checklist on an information request: overrides by item key ({key, enabled?, required?, label?, help_text?}) and custom_items to add. Items the client has already answered are never deleted, only switched off. Live requests change for the client immediately.',
  inputSchema: z.object({ id: z.string().uuid() }).merge(coworkUpdateItemsSchema),
  handler: async ({ id, ...changes }) => {
    const result = await updateCoworkRfiItems(id, changes)
    void recordCoworkWrite({
      action: 'update', entity: 'rfi', entityId: id, entityLabel: result.title,
      summary: `Changed the checklist on "${result.title}": ${result.items_on} items on, ${result.required} required`,
      payload: changes,
    })
    return result
  },
})

export const regenerateRfiLinkTool = defineTool({
  name: 'regenerate_rfi_link',
  description:
    'Create a new client link for an information request and return link_url once (30 days). Any previous link stops working immediately. Moves a draft to sent. Also returns whatsapp_url with the message ready. Does not email the client.',
  inputSchema: z.object({ id: z.string().uuid() }),
  handler: async ({ id }) => {
    const result = await regenerateCoworkRfiLink(id)
    void recordCoworkWrite({ action: 'update', entity: 'rfi', entityId: id, entityLabel: result.title, summary: `New client link for "${result.title}"` })
    return result
  },
})

export const revokeRfiLinkTool = defineTool({
  name: 'revoke_rfi_link',
  description:
    'Revoke an information request\'s client link. The client then sees "This link is no longer active" with Rob\'s contact details. Answers are kept. Returns { revoked: false } when there was no live link.',
  inputSchema: z.object({ id: z.string().uuid() }),
  handler: async ({ id }) => {
    const result = await revokeCoworkRfiLink(id)
    if (result.revoked) void recordCoworkWrite({ action: 'update', entity: 'rfi', entityId: id, entityLabel: result.title, summary: `Revoked the client link for "${result.title}"` })
    return result
  },
})

export const getRfiExportTool = defineTool({
  name: 'get_rfi_export',
  description:
    'The answers of an information request as markdown for a build brief: "Label: answer" lines by section, items the client does not have or needs help with, and every uploaded filename.',
  inputSchema: z.object({ id: z.string().uuid() }),
  handler: async ({ id }) => getCoworkRfiExport(id),
})

export const tools: McpTool[] = [
  whoami,
  listProjects,
  getProject,
  createProjectTool,
  updateProjectTool,
  createProjectPhaseTool,
  updateProjectPhaseTool,
  deleteProjectPhaseTool,
  createProjectMilestoneTool,
  updateProjectMilestoneTool,
  deleteProjectMilestoneTool,
  listTasksTool,
  createTaskTool,
  updateTaskTool,
  listEngagementTasks,
  bulkCreateEngagementTasksTool,
  updateEngagementTaskTool,
  addNoteTool,
  briefing,
  listEngagementsTool,
  getEngagementTool,
  createEngagementTool,
  updateEngagementTool,
  logTimeTool,
  updateTimeEntryTool,
  deleteTimeEntryTool,
  logExpenseTool,
  listExpensesTool,
  billExpensesTool,
  setMilestoneGateTool,
  raiseListingInvoiceTool,
  listInvoicesTool,
  raiseInvoiceTool,
  markInvoicePaidTool,
  updateInvoiceTool,
  updateInvoicePaymentTool,
  deleteInvoicePaymentTool,
  deleteInvoiceTool,
  listQuotesTool,
  getQuoteTool,
  createQuoteTool,
  updateQuoteTool,
  deleteQuoteTool,
  publishQuoteTool,
  revokeQuoteLinkTool,
  listRfisTool,
  getRfiTool,
  createRfiTool,
  updateRfiItemsTool,
  regenerateRfiLinkTool,
  revokeRfiLinkTool,
  getRfiExportTool,
  findAccountTool,
  createAccountTool,
  updateAccountTool,
  createContactTool,
  updateContactTool,
  updateCalendarEventTool,
  updateEnquiryTool,
  updateSettingsTool,
  deleteTouchpointTool,
  addTier1AccountTool,
  listOutreachCampaignsTool,
  getCampaignStatsTool,
  engagementHoursCheckTool,
  uploadEngagementDocumentTool,
  createEngagementDocumentUploadTool,
  confirmEngagementDocumentUploadTool,
  listEngagementDocumentsTool,
  deleteEngagementDocumentTool,
  recentCoworkActivityTool,
  logCallOutcomeTool,
  setPipelineStageTool,
  salesDashboardTool,
  listQueueTool,
  ...booksTools,
  ...agentTools,
  ...meetingTools,
]
