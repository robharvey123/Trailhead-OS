import type { SupabaseClient } from '@supabase/supabase-js'
import type { EngagementTaskPriority, EngagementTaskStatus } from '@/lib/types'

/**
 * Reads for a seat's Tasks, Projects and Outreach pages. Always called with
 * the signed-in user's client: RLS decides what comes back (own tasks,
 * projects and campaigns in their products). Owners previewing see more.
 */

export type SeatTask = {
  id: string
  title: string
  description: string | null
  status: EngagementTaskStatus
  priority: EngagementTaskPriority
  due_date: string | null
  project_id: string | null
  project_name: string | null
  assignee_person_id: string | null
  completed_at: string | null
}

const TASK_COLUMNS = 'id, title, description, status, priority, due_date, project_id, assignee_person_id, completed_at, project:projects(id, name, title)'

type TaskRow = Omit<SeatTask, 'project_name'> & { project: { id: string; name: string | null; title: string | null } | null }

function toTask(r: TaskRow): SeatTask {
  const { project, ...rest } = r
  return { ...rest, project_name: project ? project.title ?? project.name : null }
}

const PRIORITY_ORDER: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

export function sortTasks(tasks: SeatTask[]): SeatTask[] {
  return [...tasks].sort((a, b) => {
    const ad = a.due_date ?? '9999-12-31'
    const bd = b.due_date ?? '9999-12-31'
    if (ad !== bd) return ad < bd ? -1 : 1
    return (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9)
  })
}

/** Open tasks assigned to or raised by this person, plus the last 14 days of finished ones. */
export async function listMyTasks(supabase: SupabaseClient, personId: string | null): Promise<{ open: SeatTask[]; done: SeatTask[] }> {
  if (!personId) return { open: [], done: [] }
  const since = new Date(Date.now() - 14 * 86400000).toISOString()
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select(TASK_COLUMNS)
    .or(`assignee_person_id.eq.${personId},reporter_person_id.eq.${personId}`)
    .neq('status', 'cancelled')
    .or(`completed_at.is.null,completed_at.gte.${since}`)
    .limit(300)
  if (error) throw new Error(error.message)
  const rows = ((data ?? []) as unknown as TaskRow[]).map(toTask)
  return {
    open: sortTasks(rows.filter((t) => t.status !== 'done')),
    done: rows.filter((t) => t.status === 'done').sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')),
  }
}

export type SeatProject = {
  id: string
  name: string
  status: string | null
  description: string | null
  product_slug: string | null
  estimated_end_date: string | null
  open_tasks: number
  done_tasks: number
}

export async function listSeatProjects(supabase: SupabaseClient): Promise<SeatProject[]> {
  const { data, error } = await supabase
    .from('projects')
    .select('id, name, title, status, description, product_slug, estimated_end_date, ended_at')
    .not('product_slug', 'is', null)
    .is('ended_at', null)
    .order('name')
  if (error) throw new Error(error.message)
  const projects = (data ?? []) as Array<{ id: string; name: string | null; title: string | null; status: string | null; description: string | null; product_slug: string | null; estimated_end_date: string | null }>
  const ids = projects.map((p) => p.id)
  const counts = new Map<string, { open: number; done: number }>()
  if (ids.length) {
    const { data: tasks } = await supabase.from('engagement_tasks').select('project_id, status').in('project_id', ids).neq('status', 'cancelled')
    for (const t of (tasks ?? []) as { project_id: string; status: string }[]) {
      const c = counts.get(t.project_id) ?? { open: 0, done: 0 }
      if (t.status === 'done') c.done += 1
      else c.open += 1
      counts.set(t.project_id, c)
    }
  }
  return projects.map((p) => ({
    id: p.id,
    name: p.title ?? p.name ?? 'Untitled project',
    status: p.status,
    description: p.description,
    product_slug: p.product_slug,
    estimated_end_date: p.estimated_end_date,
    open_tasks: counts.get(p.id)?.open ?? 0,
    done_tasks: counts.get(p.id)?.done ?? 0,
  }))
}

export type SeatProjectDetail = SeatProject & {
  phases: { id: string; name: string; start_date: string | null; end_date: string | null }[]
  milestones: { id: string; name: string; due_date: string | null; completed: boolean }[]
  tasks: SeatTask[]
}

export async function getSeatProject(supabase: SupabaseClient, id: string): Promise<SeatProjectDetail | null> {
  const { data: p } = await supabase
    .from('projects')
    .select('id, name, title, status, description, product_slug, estimated_end_date')
    .eq('id', id)
    .maybeSingle()
  if (!p) return null
  const [{ data: phases }, { data: milestones }, { data: tasks }] = await Promise.all([
    supabase.from('project_phases').select('id, name, start_date, end_date, sort_order').eq('project_id', id).order('sort_order'),
    supabase.from('project_milestones').select('id, name, title, due_date, date, completed, order_index').eq('project_id', id).order('order_index'),
    supabase.from('engagement_tasks').select(TASK_COLUMNS).eq('project_id', id).neq('status', 'cancelled').limit(500),
  ])
  const all = ((tasks ?? []) as unknown as TaskRow[]).map(toTask)
  const row = p as { id: string; name: string | null; title: string | null; status: string | null; description: string | null; product_slug: string | null; estimated_end_date: string | null }
  return {
    id: row.id,
    name: row.title ?? row.name ?? 'Untitled project',
    status: row.status,
    description: row.description,
    product_slug: row.product_slug,
    estimated_end_date: row.estimated_end_date,
    open_tasks: all.filter((t) => t.status !== 'done').length,
    done_tasks: all.filter((t) => t.status === 'done').length,
    phases: ((phases ?? []) as { id: string; name: string; start_date: string | null; end_date: string | null }[]).map((ph) => ({
      id: ph.id,
      name: ph.name,
      start_date: ph.start_date,
      end_date: ph.end_date,
    })),
    milestones: ((milestones ?? []) as { id: string; name: string | null; title: string | null; due_date: string | null; date: string | null; completed: boolean | null }[]).map((m) => ({
      id: m.id,
      name: m.title ?? m.name ?? 'Milestone',
      due_date: m.due_date ?? m.date,
      completed: Boolean(m.completed),
    })),
    tasks: sortTasks(all),
  }
}

export type SeatCampaign = {
  id: string
  name: string
  status: string
  project_id: string | null
  started_at: string | null
  recipients: number
  sent: number
  delivered: number
  opened: number
  replied: number
  stopped: number
}

/** Campaigns on projects in the seat's products. Counts cover only recipients the seat can see. */
export async function listSeatCampaigns(supabase: SupabaseClient): Promise<SeatCampaign[]> {
  const { data, error } = await supabase
    .from('outreach_campaigns')
    .select('id, name, status, project_id, started_at, created_at')
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  const campaigns = (data ?? []) as { id: string; name: string; status: string; project_id: string | null; started_at: string | null }[]
  if (campaigns.length === 0) return []
  const { data: stats } = await supabase
    .from('outreach_campaign_stats')
    .select('campaign_id, recipients, stopped, replied, sent, delivered, opened')
    .in('campaign_id', campaigns.map((c) => c.id))
  const byId = new Map(((stats ?? []) as Array<Record<string, number | string>>).map((s) => [String(s.campaign_id), s]))
  return campaigns.map((c) => {
    const s = byId.get(c.id) ?? {}
    const n = (k: string) => Number(s[k] ?? 0)
    return { ...c, recipients: n('recipients'), sent: n('sent'), delivered: n('delivered'), opened: n('opened'), replied: n('replied'), stopped: n('stopped') }
  })
}

export const TASK_STATUS_LABELS: Record<EngagementTaskStatus, string> = {
  backlog: 'To do',
  in_progress: 'In progress',
  review: 'In review',
  done: 'Done',
  cancelled: 'Cancelled',
}
