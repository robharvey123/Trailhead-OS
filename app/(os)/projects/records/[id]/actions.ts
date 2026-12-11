'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/auth/roles'
import { applyProjectEngagementLink } from '@/lib/projects/engagement-link'

function revalidateProject(projectId: string, ...engagementIds: Array<string | null | undefined>) {
  revalidatePath('/projects')
  revalidatePath(`/projects/records/${projectId}`)
  for (const e of engagementIds) if (e) revalidatePath(`/engagements/${e}`)
}

/** End a project (completed | cancelled), optionally cancelling its open tasks — atomic via the end_project RPC. */
export async function endProject(input: {
  id: string
  outcome: 'completed' | 'cancelled'
  reason?: string
  cancelOpenTasks?: boolean
}): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  if (input.outcome !== 'completed' && input.outcome !== 'cancelled') return { error: 'Invalid outcome' }

  const { error } = await supabase.rpc('end_project', {
    p_id: input.id,
    p_outcome: input.outcome,
    p_reason: input.reason ?? null,
    p_cancel_tasks: !!input.cancelOpenTasks,
  })
  if (error) return { error: error.message }

  revalidateProject(input.id)
  return {}
}

/**
 * Change a project's *active-phase* status (planning → active → on_hold).
 * Terminal states (completed / cancelled) are intentionally NOT settable here —
 * those go through endProject so ended_at is stamped and open tasks are handled.
 */
const ACTIVE_PHASE_STATUSES = new Set(['planning', 'active', 'on_hold'])
export async function setProjectStatus(id: string, status: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  if (!ACTIVE_PHASE_STATUSES.has(status)) {
    return { error: 'Use “End project” to mark a project completed or cancelled.' }
  }
  const { error } = await supabase.from('projects').update({ status }).eq('id', id)
  if (error) return { error: error.message }
  revalidateProject(id)
  return {}
}

/** Reopen an ended project. Does NOT un-cancel previously cancelled tasks (by design). */
export async function reopenProject(id: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const { error } = await supabase
    .from('projects')
    .update({ status: 'active', ended_at: null, ended_reason: null })
    .eq('id', id)
  if (error) return { error: error.message }
  revalidateProject(id)
  return {}
}

/**
 * Set, change or clear (engagementId '') the project's engagement. Clients,
 * tasks and loose time then follow the engagement (see applyProjectEngagementLink).
 */
export async function setProjectEngagement(projectId: string, engagementId: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const next = engagementId || null

  // Capture the previous engagement so we can revalidate both sides.
  const { data: before } = await supabase.from('projects').select('engagement_id').eq('id', projectId).maybeSingle()
  const previous = (before?.engagement_id as string | null | undefined) ?? null
  const { error } = await supabase.from('projects').update({ engagement_id: next }).eq('id', projectId)
  if (error) return { error: error.message }

  // Keep pending roadmap imports' snapshot in step (commit re-reads the project
  // anyway, but this keeps the audit row consistent). Committed imports are left
  // as the historical record of what they actually committed to.
  if (next) {
    await supabase
      .from('roadmap_imports')
      .update({ engagement_id: next })
      .eq('project_id', projectId)
      .eq('status', 'pending')
  }

  const linked = await applyProjectEngagementLink(supabase, projectId, previous, next)
  revalidateProject(projectId, previous, next)
  revalidatePath('/tasks')
  if (linked.error) return { error: `Linked, but moving its tasks and time failed: ${linked.error}` }
  return {}
}

// ── Milestone delete (single + bulk) ───────────────────────────────────────
// Dependents are a SOFT link: tasks.custom_fields.milestone_id (no FK). We BLOCK
// delete when linked tasks exist so the tag isn't silently orphaned. Hard delete
// (milestones are plan items, not financial records).
const MAX_BULK = 100

async function milestoneTaskCount(supabase: Awaited<ReturnType<typeof createClient>>, id: string): Promise<number> {
  const { count } = await supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('custom_fields->>milestone_id', id)
  return count ?? 0
}

export async function deleteMilestone(id: string): Promise<{ error?: string; blockedCount?: number }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const blocked = await milestoneTaskCount(supabase, id)
  if (blocked > 0) {
    return { blockedCount: blocked, error: `This milestone has ${blocked} linked task${blocked === 1 ? '' : 's'}. Reassign or delete them first.` }
  }
  const { data: row } = await supabase.from('project_milestones').select('project_id').eq('id', id).maybeSingle()
  const { error } = await supabase.from('project_milestones').delete().eq('id', id)
  if (error) return { error: error.message }
  if (row?.project_id) revalidatePath(`/projects/records/${row.project_id}`)
  revalidatePath('/projects')
  return {}
}

export async function deleteMilestones(
  ids: string[]
): Promise<{ error?: string; deleted?: number; blocked?: Record<string, number> }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  if (!Array.isArray(ids) || ids.length === 0) return { error: 'No milestones selected' }
  if (ids.length > MAX_BULK) return { error: `Too many at once (max ${MAX_BULK})` }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!ids.every((id) => UUID.test(id))) return { error: 'Invalid milestone id' }

  // Single dependents query across all ids; block the whole batch if any have tasks.
  const { data: linked } = await supabase
    .from('tasks')
    .select('custom_fields')
    .in('custom_fields->>milestone_id', ids)
  const blocked: Record<string, number> = {}
  for (const row of (linked ?? []) as Array<{ custom_fields: Record<string, unknown> | null }>) {
    const mid = (row.custom_fields?.milestone_id ?? row.custom_fields?.milestoneId) as string | undefined
    if (mid && ids.includes(mid)) blocked[mid] = (blocked[mid] ?? 0) + 1
  }
  if (Object.keys(blocked).length > 0) return { blocked }

  const { data: rows } = await supabase.from('project_milestones').select('project_id').in('id', ids).limit(1)
  const { error } = await supabase.from('project_milestones').delete().in('id', ids)
  if (error) return { error: error.message }
  const projectId = rows?.[0]?.project_id
  if (projectId) revalidatePath(`/projects/records/${projectId}`)
  revalidatePath('/projects')
  return { deleted: ids.length }
}

// ── Project page: Details cards, phases and milestones ─────────────────────

const fdText = (fd: FormData, k: string) => {
  const v = fd.get(k)
  return typeof v === 'string' ? v.trim() : ''
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Saves one card of the project's Details tab (Settings-style: each card writes its own columns). */
export async function saveProjectSection(id: string, section: 'basics' | 'dates' | 'client', fd: FormData): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const patch: Record<string, unknown> = {}
  if (section === 'basics') {
    const name = fdText(fd, 'name')
    if (!name) return { error: 'Name is required.' }
    patch.name = name
    patch.title = name
    patch.owner = fdText(fd, 'owner') || null
    patch.description = fdText(fd, 'description') || null
    patch.brief = fdText(fd, 'brief') || null
  } else if (section === 'dates') {
    const start = fdText(fd, 'start_date') || null
    const end = fdText(fd, 'end_date') || null
    const est = fdText(fd, 'estimated_end_date') || null
    if (start && end && end < start) return { error: 'End date is before the start date.' }
    patch.start_date = start
    patch.end_date = end
    patch.estimated_end_date = est
  } else if (section === 'client') {
    // Only a standalone project (or one under an internal engagement with no
    // end client) keeps its own client; otherwise the engagement's wins.
    const { data: row } = await supabase
      .from('projects')
      .select('engagement:engagements(end_client_account_id)')
      .eq('id', id)
      .maybeSingle()
    const eng = (row as { engagement?: { end_client_account_id: string | null } | null } | null)?.engagement
    if (eng?.end_client_account_id) return { error: 'This project takes its client from its engagement. Change it on the engagement.' }
    patch.account_id = fdText(fd, 'account_id') || null
  }
  const { error } = await supabase.from('projects').update(patch).eq('id', id)
  if (error) return { error: error.message }
  revalidateProject(id)
  return {}
}

export async function savePhase(input: {
  projectId: string
  id?: string
  name: string
  start_date: string | null
  end_date: string | null
}): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const name = input.name.trim()
  if (!name) return { error: 'Give the phase a name.' }
  for (const d of [input.start_date, input.end_date]) if (d && !ISO_DATE.test(d)) return { error: 'Dates must be YYYY-MM-DD.' }
  if (input.start_date && input.end_date && input.end_date < input.start_date) return { error: 'The phase ends before it starts.' }
  const row = { name, start_date: input.start_date || null, end_date: input.end_date || null }
  if (input.id) {
    const { error } = await supabase.from('project_phases').update(row).eq('id', input.id).eq('project_id', input.projectId)
    if (error) return { error: error.message }
  } else {
    const { data: last } = await supabase.from('project_phases').select('sort_order').eq('project_id', input.projectId).order('sort_order', { ascending: false }).limit(1)
    const sort = ((last?.[0]?.sort_order as number | undefined) ?? -1) + 1
    const { error } = await supabase.from('project_phases').insert({ ...row, project_id: input.projectId, sort_order: sort })
    if (error) return { error: error.message }
  }
  revalidateProject(input.projectId)
  return {}
}

export async function deletePhase(projectId: string, id: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const { error } = await supabase.from('project_phases').delete().eq('id', id).eq('project_id', projectId)
  if (error) return { error: error.message }
  revalidateProject(projectId)
  return {}
}

/** Create or edit a milestone. Writes both the current (title, due_date, status) and legacy (name, date, completed) columns. */
export async function saveMilestone(input: {
  projectId: string
  id?: string
  title?: string
  due_date?: string
  status?: 'pending' | 'achieved' | 'missed'
}): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  const patch: Record<string, unknown> = {}
  if (input.title !== undefined) {
    const t = input.title.trim()
    if (!t) return { error: 'Give the milestone a name.' }
    patch.title = t
    patch.name = t
  }
  if (input.due_date !== undefined) {
    if (!ISO_DATE.test(input.due_date)) return { error: 'Pick a due date.' }
    patch.due_date = input.due_date
    patch.date = input.due_date
  }
  if (input.status !== undefined) {
    if (!['pending', 'achieved', 'missed'].includes(input.status)) return { error: 'Invalid status' }
    patch.status = input.status
    patch.completed = input.status === 'achieved'
    patch.completed_at = input.status === 'achieved' ? new Date().toISOString() : null
  }
  if (input.id) {
    const { error } = await supabase.from('project_milestones').update(patch).eq('id', input.id).eq('project_id', input.projectId)
    if (error) return { error: error.message }
  } else {
    if (!patch.title || !patch.due_date) return { error: 'A milestone needs a name and a date.' }
    const { error } = await supabase.from('project_milestones').insert({ ...patch, project_id: input.projectId, status: patch.status ?? 'pending' })
    if (error) return { error: error.message }
  }
  revalidateProject(input.projectId)
  return {}
}
