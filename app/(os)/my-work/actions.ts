'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { createTimeEntry } from '@/lib/db/timesheet'
import { contributorRate } from '@/lib/db/contributors'
import { pushToPerson } from '@/lib/push/server'
import type { EngagementTask, EngagementTaskPriority, EngagementTaskStatus } from '@/lib/types'

/** Fire-and-forget "task assigned to you" push, skipping self-assignment. */
async function notifyAssignment(taskId: string, title: string, assigneePersonId: string, assignerUserId: string, assignerName: string) {
  await pushToPerson(
    assigneePersonId,
    {
      title: 'New task assigned',
      body: `${assignerName} assigned “${title}” to you`,
      url: `/my-work/${taskId}`,
      tag: `task:${taskId}`,
      category: 'push_task_assigned',
    },
    assignerUserId
  )
}

async function currentPersonId() {
  const profile = await getCurrentProfile()
  return profile?.person_id ?? null
}

function revalidateTask(engagementId?: string | null, taskId?: string) {
  revalidatePath('/tasks') // canonical engagement_tasks views
  revalidatePath('/dashboard') // active-project-tasks widget
  revalidatePath('/my-work')
  if (taskId) revalidatePath(`/my-work/${taskId}`)
  if (engagementId) revalidatePath(`/engagements/${engagementId}/tasks`)
}

export interface CreateTaskInput {
  title: string
  description?: string | null
  engagementId?: string | null
  projectId?: string | null
  assigneePersonId?: string | null
  priority?: EngagementTaskPriority
  dueDate?: string | null
  labels?: string[]
  /** CRM links: the task shows on that account's or contact's page too. */
  accountId?: string | null
  contactId?: string | null
  /** How long it takes, for the day planner. */
  estimateMinutes?: number | null
}

export async function createTask(input: CreateTaskInput): Promise<{ task?: EngagementTask; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const personId = await currentPersonId()
  if (!personId) return { error: 'Your login has no linked person record — ask an admin to link one.' }
  if (!input.title?.trim()) return { error: 'Title is required' }

  // A project task rolls up to the project's engagement when none is given.
  let engagementId = input.engagementId || null
  if (!engagementId && input.projectId) {
    const { data: proj } = await supabase.from('projects').select('engagement_id').eq('id', input.projectId).maybeSingle()
    engagementId = (proj?.engagement_id as string | null | undefined) ?? null
  }

  // Reporter is always the current person — never trusted from client input.
  const { data, error } = await supabase
    .from('engagement_tasks')
    .insert({
      title: input.title.trim(),
      description: input.description?.trim() || null,
      engagement_id: engagementId,
      project_id: input.projectId || null,
      assignee_person_id: input.assigneePersonId || null,
      reporter_person_id: personId,
      priority: input.priority ?? 'normal',
      due_date: input.dueDate || null,
      labels: input.labels ?? [],
      account_id: input.accountId || null,
      contact_id: input.contactId || null,
      created_by: user.id,
      // Only sent when given, so quick add keeps working before the planner SQL is run.
      ...(input.estimateMinutes ? { estimate_minutes: Math.round(input.estimateMinutes) } : {}),
    })
    .select('*')
    .single()
  if (error) return { error: error.message }
  revalidateTask(data.engagement_id, data.id)
  if (input.projectId) revalidatePath(`/projects/records/${input.projectId}`)
  if (input.accountId) revalidatePath(`/crm/accounts/${input.accountId}`)
  if (input.contactId) revalidatePath(`/crm/contacts/${input.contactId}`)

  if (input.assigneePersonId) {
    const profile = await getCurrentProfile(supabase)
    void notifyAssignment(data.id, data.title as string, input.assigneePersonId, user.id, profile?.display_name || 'Someone').catch(() => {})
  }
  return { task: data as EngagementTask }
}

export async function updateTask(
  id: string,
  patch: { title?: string; description?: string | null; priority?: EngagementTaskPriority; dueDate?: string | null; labels?: string[] }
): Promise<{ error?: string }> {
  const supabase = await createClient()
  const update: Record<string, unknown> = {}
  if (patch.title !== undefined) update.title = patch.title.trim()
  if (patch.description !== undefined) update.description = patch.description?.trim() || null
  if (patch.priority !== undefined) update.priority = patch.priority
  if (patch.dueDate !== undefined) update.due_date = patch.dueDate || null
  if (patch.labels !== undefined) update.labels = patch.labels
  const { data, error } = await supabase.from('engagement_tasks').update(update).eq('id', id).select('engagement_id').single()
  if (error) return { error: error.message }
  revalidateTask(data?.engagement_id, id)
  return {}
}

/** Kanban drag-drop. status_changed activity + completed_at are handled by DB triggers. */
export async function moveTask(id: string, status: EngagementTaskStatus, position: number): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('engagement_tasks')
    .update({ status, position })
    .eq('id', id)
    .select('engagement_id')
    .single()
  if (error) return { error: error.message }
  revalidateTask(data?.engagement_id, id)
  return {}
}

/** Mark a task done from outside the kanban (the dashboard's complete button). completed_at is set by trigger. */
export async function completeTask(id: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('engagement_tasks')
    .update({ status: 'done' })
    .eq('id', id)
    .select('engagement_id')
    .single()
  if (error) return { error: error.message }
  revalidateTask(data?.engagement_id, id)
  return {}
}

export async function assignTask(id: string, personId: string | null): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { data, error } = await supabase
    .from('engagement_tasks')
    .update({ assignee_person_id: personId })
    .eq('id', id)
    .select('engagement_id, title')
    .single()
  if (error) return { error: error.message }
  revalidateTask(data?.engagement_id, id)

  if (personId && user) {
    const profile = await getCurrentProfile(supabase)
    void notifyAssignment(id, data.title as string, personId, user.id, profile?.display_name || 'Someone').catch(() => {})
  }
  return {}
}

export async function addComment(taskId: string, body: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  const personId = await currentPersonId()
  if (!personId) return { error: 'Your login has no linked person record — cannot comment.' }
  if (!body?.trim()) return { error: 'Comment is empty' }
  const { error } = await supabase
    .from('engagement_task_comments')
    .insert({ task_id: taskId, author_person_id: personId, body: body.trim() })
  if (error) return { error: error.message }
  revalidatePath(`/my-work/${taskId}`)
  return {}
}

/**
 * Log a manual time entry against a task. Resolves engagement/project from the
 * task, attributes the entry to the caller's person, and snapshots the rate from
 * engagement_contributors (reusing createTimeEntry's rate logic — same as the
 * timer stop flow). Logging against an engagement-linked task requires you to be
 * an active contributor on that engagement.
 */
export async function logTaskTime(
  taskId: string,
  input: { hours: number; date: string; description?: string; billable: boolean }
): Promise<{ error?: string }> {
  const supabase = await createClient()
  const personId = await currentPersonId()
  if (!personId) return { error: 'Your login has no linked person record — cannot log time.' }

  const minutes = Math.round((Number(input.hours) || 0) * 60)
  if (minutes <= 0) return { error: 'Enter a number of hours greater than zero.' }

  const { data: task } = await supabase
    .from('engagement_tasks')
    .select('id, engagement_id, project_id')
    .eq('id', taskId)
    .maybeSingle()
  if (!task) return { error: 'Task not found.' }

  // Contributor gate: an engagement-linked task can only be timed by an active
  // contributor (the rate snapshot would otherwise be meaningless).
  if (task.engagement_id) {
    const rate = await contributorRate(task.engagement_id, personId, supabase)
    if (rate == null) return { error: 'You must be a contributor on this engagement to log time against its tasks.' }
  }

  try {
    await createTimeEntry(
      {
        task_id: taskId,
        engagement_id: task.engagement_id,
        project_id: task.project_id,
        person_id: personId,
        entry_date: input.date,
        duration_minutes: minutes,
        description: input.description?.trim() || null,
        billable: input.billable,
      },
      supabase
    )
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to log time.' }
  }

  revalidatePath(`/my-work/${taskId}`)
  if (task.project_id) revalidatePath(`/projects/records/${task.project_id}`)
  return {}
}

export async function markRead(taskId: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  const personId = await currentPersonId()
  if (!personId) return {}
  const { error } = await supabase
    .from('engagement_task_read_state')
    .upsert({ person_id: personId, task_id: taskId, last_read_at: new Date().toISOString() }, { onConflict: 'person_id,task_id' })
  if (error) return { error: error.message }
  return {}
}

export interface BulkTaskPatch {
  status?: EngagementTaskStatus
  priority?: EngagementTaskPriority
  /** undefined leaves it; null clears it. */
  dueDate?: string | null
  assigneePersonId?: string | null
  /** Labels to add and remove, applied per task so other labels are kept. */
  addLabels?: string[]
  removeLabels?: string[]
}

const MAX_BULK_TASKS = 200
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * One change applied to many tasks: the list's bulk bar, and the single-row
 * reschedule and waiting toggles (which are just a bulk of one). RLS decides
 * which rows the caller may touch; rows it may not are left as they were.
 */
export async function bulkUpdateTasks(ids: string[], patch: BulkTaskPatch): Promise<{ updated?: number; error?: string }> {
  if (!Array.isArray(ids) || ids.length === 0) return { error: 'No tasks selected' }
  if (ids.length > MAX_BULK_TASKS) return { error: `Too many at once (max ${MAX_BULK_TASKS})` }
  if (!ids.every((id) => UUID_RE.test(id))) return { error: 'Invalid task id' }
  if (patch.dueDate && !DATE_RE.test(patch.dueDate)) return { error: 'Invalid date' }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  const update: Record<string, unknown> = {}
  if (patch.status !== undefined) update.status = patch.status
  if (patch.priority !== undefined) update.priority = patch.priority
  if (patch.dueDate !== undefined) update.due_date = patch.dueDate
  if (patch.assigneePersonId !== undefined) update.assignee_person_id = patch.assigneePersonId

  const labelChange = (patch.addLabels?.length ?? 0) + (patch.removeLabels?.length ?? 0) > 0
  let rows: { id: string; engagement_id: string | null; title: string; labels: string[] | null }[] = []

  if (Object.keys(update).length > 0) {
    const { data, error } = await supabase
      .from('engagement_tasks')
      .update(update)
      .in('id', ids)
      .select('id, engagement_id, title, labels')
    if (error) return { error: error.message }
    rows = data ?? []
  }

  if (labelChange) {
    if (rows.length === 0) {
      const { data, error } = await supabase.from('engagement_tasks').select('id, engagement_id, title, labels').in('id', ids)
      if (error) return { error: error.message }
      rows = data ?? []
    }
    const remove = new Set((patch.removeLabels ?? []).map((l) => l.toLowerCase()))
    for (const row of rows) {
      const current = row.labels ?? []
      const next = current.filter((l) => !remove.has(l.toLowerCase()))
      for (const add of patch.addLabels ?? []) {
        if (!next.some((l) => l.toLowerCase() === add.toLowerCase())) next.push(add)
      }
      if (next.join('\u0000') === current.join('\u0000')) continue
      const { error } = await supabase.from('engagement_tasks').update({ labels: next }).eq('id', row.id)
      if (error) return { error: error.message }
    }
  }

  const engagements = new Set(rows.map((r) => r.engagement_id).filter(Boolean) as string[])
  revalidateTask()
  for (const e of engagements) revalidatePath(`/engagements/${e}/tasks`)

  if (patch.assigneePersonId) {
    const profile = await getCurrentProfile(supabase)
    if (patch.assigneePersonId !== profile?.person_id) {
      const name = profile?.display_name || 'Someone'
      for (const row of rows) {
        void notifyAssignment(row.id, row.title, patch.assigneePersonId, user.id, name).catch(() => {})
      }
    }
  }
  return { updated: rows.length }
}

/**
 * Deletes tasks for good: the list's bulk bar, a row's menu and the task page.
 * Comments, activity and read state go with them; logged time and meeting
 * actions stay, unlinked. RLS decides which rows the caller may delete (admins,
 * or the person who raised the task); the count says how many actually went.
 */
export async function deleteTasks(ids: string[]): Promise<{ deleted?: number; error?: string }> {
  if (!Array.isArray(ids) || ids.length === 0) return { error: 'No tasks selected' }
  if (ids.length > MAX_BULK_TASKS) return { error: `Too many at once (max ${MAX_BULK_TASKS})` }
  if (!ids.every((id) => UUID_RE.test(id))) return { error: 'Invalid task id' }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  const { data, error } = await supabase
    .from('engagement_tasks')
    .delete()
    .in('id', ids)
    .select('id, engagement_id, project_id, account_id, contact_id')
  if (error) return { error: error.message }
  const rows = data ?? []
  if (rows.length === 0) return { error: "You can't delete these tasks" }

  revalidateTask()
  for (const r of rows) {
    if (r.engagement_id) revalidatePath(`/engagements/${r.engagement_id}/tasks`)
    if (r.project_id) revalidatePath(`/projects/${r.project_id}`)
    if (r.account_id) revalidatePath(`/crm/accounts/${r.account_id}`)
    if (r.contact_id) revalidatePath(`/crm/contacts/${r.contact_id}`)
  }
  return { deleted: rows.length }
}
