'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import type { EngagementTaskStatus } from '@/lib/types'

export type TaskActionResult = { ok: true } | { ok: false; error: string }

const STATUSES: EngagementTaskStatus[] = ['backlog', 'in_progress', 'review', 'done']

/** Add a task for yourself. RLS needs the Tasks switch on Edit; a project must be in your products. */
export async function addMyTask(input: { title: string; dueDate?: string | null; projectId?: string | null; priority?: string | null }): Promise<TaskActionResult> {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile?.person_id) return { ok: false, error: 'Your login is not linked to a person yet. Ask Rob to re-save your access.' }
  const title = input.title.trim()
  if (!title) return { ok: false, error: 'Give the task a name.' }
  if (title.length > 200) return { ok: false, error: 'Keep the name under 200 characters.' }
  const due = input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate) ? input.dueDate : null

  let engagementId: string | null = null
  if (input.projectId) {
    const { data: project } = await supabase.from('projects').select('engagement_id').eq('id', input.projectId).maybeSingle()
    if (!project) return { ok: false, error: 'That project is not one of yours.' }
    engagementId = (project.engagement_id as string | null) ?? null
  }

  const { error } = await supabase.from('engagement_tasks').insert({
    title,
    due_date: due,
    project_id: input.projectId ?? null,
    engagement_id: engagementId,
    assignee_person_id: profile.person_id,
    reporter_person_id: profile.person_id,
    created_by: profile.id,
    status: 'backlog',
    priority: input.priority && ['low', 'normal', 'high', 'urgent'].includes(input.priority) ? input.priority : 'normal',
  })
  if (error) return { ok: false, error: error.code === '42501' ? 'You can view tasks but not add them.' : error.message }
  revalidatePath('/sales', 'layout')
  return { ok: true }
}

/** Move a task you can see to another status (ticking it off sets Done). */
export async function setMyTaskStatus(id: string, status: EngagementTaskStatus): Promise<TaskActionResult> {
  if (!STATUSES.includes(status)) return { ok: false, error: 'Unknown status.' }
  const supabase = await createClient()
  const { data, error } = await supabase.from('engagement_tasks').update({ status }).eq('id', id).select('id')
  if (error) return { ok: false, error: error.code === '42501' ? 'You can view this task but not change it.' : error.message }
  if (!data || data.length === 0) return { ok: false, error: 'You can view this task but not change it.' }
  revalidatePath('/sales', 'layout')
  return { ok: true }
}
