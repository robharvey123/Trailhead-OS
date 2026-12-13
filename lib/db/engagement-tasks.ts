import { createClient } from '@/lib/supabase/server'
import type {
  EngagementTask,
  EngagementTaskActivity,
  EngagementTaskCommentWithAuthor,
  EngagementTaskPriority,
  EngagementTaskStatus,
  EngagementTaskWithRelations,
} from '@/lib/types'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

async function getSupabase(client?: SupabaseClient) {
  return client ?? createClient()
}

const TASK_SELECT =
  '*, assignee:people!assignee_person_id(id, full_name), reporter:people!reporter_person_id(id, full_name), engagement:engagements(id, name), project:projects(id, name)'

/** All tasks on one engagement (RLS scopes what the caller can see). For the kanban board. */
export async function listEngagementTasks(
  engagementId: string,
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select(TASK_SELECT)
    .eq('engagement_id', engagementId)
    .order('status')
    .order('position', { ascending: true })
  if (error) throw new Error(error.message || 'Failed to load tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

/** Tasks scoped to a single project (project_id) — for the project detail board. */
export async function listProjectTasks(
  projectId: string,
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select(TASK_SELECT)
    .eq('project_id', projectId)
    .order('status')
    .order('position', { ascending: true })
  if (error) throw new Error(error.message || 'Failed to load project tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

/** Optional status/priority filters for the project-scoped task list. */
export interface ProjectEngagementTaskFilters {
  status?: EngagementTaskStatus
  priority?: EngagementTaskPriority
}

/**
 * Project-scoped task list with optional status/priority filters. Backs the MCP
 * `list_engagement_tasks` tool. Like {@link listProjectTasks} but filterable.
 */
export async function listProjectEngagementTasks(
  projectId: string,
  filters: ProjectEngagementTaskFilters = {},
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations[]> {
  const supabase = await getSupabase(client)
  let query = supabase
    .from('engagement_tasks')
    .select(TASK_SELECT)
    .eq('project_id', projectId)

  if (filters.status) {
    query = query.eq('status', filters.status)
  }

  if (filters.priority) {
    query = query.eq('priority', filters.priority)
  }

  const { data, error } = await query
    .order('status')
    .order('position', { ascending: true })
  if (error) throw new Error(error.message || 'Failed to load project tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

/** A row for the dashboard "active project tasks" widget. */
export interface ActiveProjectTaskRow {
  id: string
  title: string
  status: EngagementTaskStatus
  priority: EngagementTaskPriority
  due_date: string | null
  position: number
  project_id: string
  project_name: string
}

// "Ended" projects per brief 9 = status in (completed, cancelled). Everything
// else (planning / active / on_hold) counts as active for the dashboard.
const ENDED_PROJECT_STATUSES = new Set(['completed', 'cancelled'])

/**
 * Open engagement_tasks (status not done/cancelled) that belong to a still-active
 * project. Backs the dashboard widget. RLS-scoped: pass the request-scoped
 * (anon/cookie) client so the caller only sees what their role allows — never the
 * service-role client here.
 *
 * The project-active check is done in JS after an inner join, so it doesn't
 * depend on PostgREST embedded-filter behaviour.
 */
export async function listOpenEngagementTasksOnActiveProjects(
  client?: SupabaseClient
): Promise<ActiveProjectTaskRow[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select('id, title, status, priority, due_date, position, project_id, projects!inner(id, name, status)')
    .not('status', 'in', '(done,cancelled)')
    .not('project_id', 'is', null)
  if (error) throw new Error(error.message || 'Failed to load active project tasks')

  type Row = {
    id: string
    title: string
    status: EngagementTaskStatus
    priority: EngagementTaskPriority
    due_date: string | null
    position: number
    project_id: string
    projects: { id: string; name: string; status: string } | { id: string; name: string; status: string }[] | null
  }

  return ((data ?? []) as unknown as Row[]).flatMap((row) => {
    const project = Array.isArray(row.projects) ? row.projects[0] ?? null : row.projects
    if (!project || ENDED_PROJECT_STATUSES.has(project.status)) return []
    return [
      {
        id: row.id,
        title: row.title,
        status: row.status,
        priority: row.priority,
        due_date: row.due_date,
        position: row.position,
        project_id: project.id,
        project_name: project.name,
      },
    ]
  })
}

/** One row for {@link bulkCreateEngagementTasks}. */
export interface BulkEngagementTaskInput {
  title: string
  description?: string | null
  status?: EngagementTaskStatus
  priority?: EngagementTaskPriority
  due_date?: string | null
  labels?: string[]
}

/**
 * Insert many engagement_tasks against one project in a single call — for
 * roadmap imports driven from Claude (MCP `bulk_create_engagement_tasks`).
 *
 * The engagement is derived from the project (mirroring the roadmap-import
 * commit flow): tasks inherit the project's `engagement_id`. `position` is
 * auto-assigned sequentially from the current max on the project so new rows
 * append after any existing ones.
 */
export async function bulkCreateEngagementTasks(
  projectId: string,
  tasks: BulkEngagementTaskInput[],
  client?: SupabaseClient
): Promise<EngagementTask[]> {
  if (tasks.length === 0) {
    throw new Error('Provide at least one task to create')
  }

  const supabase = await getSupabase(client)

  const { data: project, error: projectError } = await supabase
    .from('projects')
    .select('id, engagement_id')
    .eq('id', projectId)
    .maybeSingle()
  if (projectError) throw new Error(projectError.message || 'Failed to load project')
  if (!project) throw new Error(`Project not found: ${projectId}`)

  // Append after existing tasks on this project rather than colliding at 0.
  const { data: lastRow, error: lastError } = await supabase
    .from('engagement_tasks')
    .select('position')
    .eq('project_id', projectId)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (lastError) throw new Error(lastError.message || 'Failed to load task positions')
  let position = (lastRow?.position ?? 0) + 1

  const rows = tasks.map((task) => {
    const title = task.title?.trim()
    if (!title) throw new Error('Each task needs a non-empty title')
    return {
      engagement_id: project.engagement_id ?? null,
      project_id: projectId,
      title,
      description: task.description?.trim() || null,
      status: task.status ?? 'backlog',
      priority: task.priority ?? 'normal',
      due_date: task.due_date || null,
      labels: task.labels ?? [],
      position: position++,
    }
  })

  const { data, error } = await supabase.from('engagement_tasks').insert(rows).select('*')
  if (error) throw new Error(error.message || 'Failed to create tasks')
  return (data ?? []) as EngagementTask[]
}

/** Partial-update payload for {@link updateEngagementTask}. Only supplied keys change. */
export interface UpdateEngagementTaskInput {
  title?: string
  description?: string | null
  status?: EngagementTaskStatus
  priority?: EngagementTaskPriority
  due_date?: string | null
  labels?: string[]
  position?: number
}

/**
 * Patch a single engagement_task and return it with relations (same shape as
 * {@link listProjectEngagementTasks}). Backs the MCP `update_engagement_task`
 * tool. Throws if the row does not exist.
 *
 * NOTE: `completed_at` and `updated_at` are managed by DB triggers
 * (`engagement_tasks_set_completed_at` stamps/clears completed_at on status
 * transitions to/from `done`; `engagement_tasks_updated_at` bumps updated_at),
 * so we deliberately do not set either column here.
 */
export async function updateEngagementTask(
  id: string,
  patch: UpdateEngagementTaskInput,
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations> {
  const supabase = await getSupabase(client)

  // Fetch first so a missing row surfaces as a clean "not found" error.
  const { data: existing, error: fetchError } = await supabase
    .from('engagement_tasks')
    .select('id')
    .eq('id', id)
    .maybeSingle()
  if (fetchError) throw new Error(fetchError.message || 'Failed to load task')
  if (!existing) throw new Error(`Engagement task not found: ${id}`)

  const update: Record<string, unknown> = {}
  if (patch.title !== undefined) {
    const title = patch.title.trim()
    if (!title) throw new Error('title cannot be empty')
    update.title = title
  }
  if (patch.description !== undefined) update.description = patch.description?.trim() || null
  if (patch.status !== undefined) update.status = patch.status
  if (patch.priority !== undefined) update.priority = patch.priority
  if (patch.due_date !== undefined) update.due_date = patch.due_date || null
  if (patch.labels !== undefined) update.labels = patch.labels
  if (patch.position !== undefined) update.position = patch.position

  if (Object.keys(update).length === 0) {
    throw new Error('No changes supplied')
  }

  const { data, error } = await supabase
    .from('engagement_tasks')
    .update(update)
    .eq('id', id)
    .select(TASK_SELECT)
    .single()
  if (error) throw new Error(error.message || 'Failed to update task')
  return data as unknown as EngagementTaskWithRelations
}

export type MyTaskMode = 'assigned' | 'reported' | 'engagements'

/** Personal-board queries. RLS already restricts visibility; these scope further by mode. */
export async function listMyTasks(
  mode: MyTaskMode,
  personId: string,
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations[]> {
  const supabase = await getSupabase(client)
  let query = supabase.from('engagement_tasks').select(TASK_SELECT)

  if (mode === 'assigned') {
    query = query.eq('assignee_person_id', personId)
  } else if (mode === 'reported') {
    query = query.eq('reporter_person_id', personId)
  } else {
    // All tasks on engagements this person actively contributes to.
    const { data: ecs } = await supabase
      .from('engagement_contributors')
      .select('engagement_id')
      .eq('person_id', personId)
      .eq('is_active', true)
    const ids = (ecs ?? []).map((e) => e.engagement_id)
    if (ids.length === 0) return []
    query = query.in('engagement_id', ids)
  }

  // due_date asc nulls last, then created desc (priority ordering applied client-side).
  const { data, error } = await query.order('due_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false })
  if (error) throw new Error(error.message || 'Failed to load tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

export async function getEngagementTask(id: string, client?: SupabaseClient): Promise<EngagementTaskWithRelations | null> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase.from('engagement_tasks').select(TASK_SELECT).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message || 'Failed to load task')
  return (data as unknown as EngagementTaskWithRelations | null) ?? null
}

export async function listTaskComments(taskId: string, client?: SupabaseClient): Promise<EngagementTaskCommentWithAuthor[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('engagement_task_comments')
    .select('*, author:people!author_person_id(id, full_name)')
    .eq('task_id', taskId)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message || 'Failed to load comments')
  return (data ?? []) as unknown as EngagementTaskCommentWithAuthor[]
}

export async function listTaskActivity(taskId: string, client?: SupabaseClient): Promise<EngagementTaskActivity[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('engagement_task_activity')
    .select('*')
    .eq('task_id', taskId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message || 'Failed to load activity')
  return (data ?? []) as unknown as EngagementTaskActivity[]
}

/**
 * Everything the /tasks list needs in one query: every open task the caller can
 * see (RLS scopes it), plus anything finished in the last `doneDays` days so a
 * mis-tap can be undone and the day's progress stays visible.
 */
export async function listTaskListRows(
  client?: SupabaseClient,
  doneDays = 14
): Promise<EngagementTaskWithRelations[]> {
  const supabase = await getSupabase(client)
  const since = new Date(Date.now() - doneDays * 86_400_000).toISOString()
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select(TASK_SELECT)
    .or(`status.in.(backlog,in_progress,review),completed_at.gte.${since}`)
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(error.message || 'Failed to load tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

/**
 * Tasks linked to a CRM account or contact: open ones plus anything finished
 * in the last 30 days, for the Tasks section on those pages.
 */
export async function listLinkedTasks(
  link: { accountId?: string; contactId?: string },
  client?: SupabaseClient
): Promise<EngagementTaskWithRelations[]> {
  if (!link.accountId && !link.contactId) return []
  const supabase = await getSupabase(client)
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  let query = supabase
    .from('engagement_tasks')
    .select(TASK_SELECT)
    .or(`status.in.(backlog,in_progress,review),completed_at.gte.${since}`)
  query = link.accountId ? query.eq('account_id', link.accountId) : query.eq('contact_id', link.contactId as string)
  const { data, error } = await query
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) throw new Error(error.message || 'Failed to load linked tasks')
  return (data ?? []) as unknown as EngagementTaskWithRelations[]
}

export interface ReminderRow {
  id: string
  title: string
  remind_at: string
  contact_id: string | null
  account_id: string | null
  contact: { id: string; name: string } | null
  account: { id: string; name: string } | null
}

/**
 * Open follow-up reminders due within `days` (overdue included), for one
 * person plus unassigned ones. Empty, not an error, before the reminders SQL
 * has been run.
 */
export async function listUpcomingReminders(
  personId: string | null,
  days = 7,
  client?: SupabaseClient
): Promise<ReminderRow[]> {
  const supabase = await getSupabase(client)
  const until = new Date(Date.now() + days * 86_400_000).toISOString()
  let query = supabase
    .from('engagement_tasks')
    .select('id, title, remind_at, contact_id, account_id, contact:contacts(id, name), account:accounts(id, name)')
    .not('remind_at', 'is', null)
    .lte('remind_at', until)
    .in('status', ['backlog', 'in_progress', 'review'])
  if (personId) query = query.or(`assignee_person_id.eq.${personId},assignee_person_id.is.null`)
  const { data, error } = await query.order('remind_at', { ascending: true }).limit(30)
  if (error) return []
  return (data ?? []) as unknown as ReminderRow[]
}
