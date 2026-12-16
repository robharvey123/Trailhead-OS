'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getMeeting, listMeetingActions, type MeetingAction, type MeetingWithRelations } from '@/lib/db/meetings'

// Manual meeting ↔ account / contact linking. Runs as the signed-in user, so the
// join tables' "authenticated full access" RLS is the authorisation boundary. Each
// action revalidates the meeting detail page so the chips refresh.

type Result = { error?: string }

function revalidate(meetingId: string) {
  revalidatePath(`/crm/meetings/${meetingId}`)
}

export async function addMeetingAccount(meetingId: string, accountId: string): Promise<Result> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('meeting_accounts')
    .upsert({ meeting_id: meetingId, account_id: accountId }, { onConflict: 'meeting_id,account_id', ignoreDuplicates: true })
  if (error) return { error: error.message }

  // Populate the legacy primary account if the meeting had none.
  const { data: mtg } = await supabase.from('meetings').select('account_id').eq('id', meetingId).maybeSingle()
  if (mtg && !mtg.account_id) {
    await supabase.from('meetings').update({ account_id: accountId }).eq('id', meetingId)
  }
  revalidate(meetingId)
  return {}
}

export async function removeMeetingAccount(meetingId: string, accountId: string): Promise<Result> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('meeting_accounts')
    .delete()
    .eq('meeting_id', meetingId)
    .eq('account_id', accountId)
  if (error) return { error: error.message }

  // If we just removed the primary, repoint it at a remaining linked account (or null).
  const { data: mtg } = await supabase.from('meetings').select('account_id').eq('id', meetingId).maybeSingle()
  if (mtg?.account_id === accountId) {
    const { data: remaining } = await supabase
      .from('meeting_accounts')
      .select('account_id')
      .eq('meeting_id', meetingId)
      .limit(1)
    await supabase.from('meetings').update({ account_id: remaining?.[0]?.account_id ?? null }).eq('id', meetingId)
  }
  revalidate(meetingId)
  return {}
}

export async function addMeetingContact(meetingId: string, contactId: string): Promise<Result> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('meeting_contacts')
    .upsert({ meeting_id: meetingId, contact_id: contactId }, { onConflict: 'meeting_id,contact_id', ignoreDuplicates: true })
  if (error) return { error: error.message }
  revalidate(meetingId)
  return {}
}

export async function removeMeetingContact(meetingId: string, contactId: string): Promise<Result> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('meeting_contacts')
    .delete()
    .eq('meeting_id', meetingId)
    .eq('contact_id', contactId)
  if (error) return { error: error.message }
  revalidate(meetingId)
  return {}
}

// ---------------------------------------------------------------------------
// Filing: engagement, project and area, and "this meeting is filed".
// ---------------------------------------------------------------------------

export interface MeetingFilingInput {
  engagementId: string | null
  projectId: string | null
  productSlug: string | null
  /** true marks the meeting filed (leaves Needs filing); false reopens it. */
  filed?: boolean
}

export async function saveMeetingFiling(meetingId: string, input: MeetingFilingInput): Promise<Result> {
  const supabase = await createClient()
  const patch: Record<string, unknown> = {
    engagement_id: input.engagementId || null,
    project_id: input.projectId || null,
    product_slug: input.productSlug || null,
  }
  // A project with an area hands it down when none was picked.
  if (input.projectId && !input.productSlug) {
    const { data: project } = await supabase
      .from('projects')
      .select('product_slug')
      .eq('id', input.projectId)
      .maybeSingle()
    if (project?.product_slug) patch.product_slug = project.product_slug
  }
  if (input.filed !== undefined) patch.filed_at = input.filed ? new Date().toISOString() : null
  const { error } = await supabase.from('meetings').update(patch).eq('id', meetingId)
  if (error) return { error: error.message }
  revalidate(meetingId)
  revalidatePath('/crm/meetings')
  return {}
}

// ---------------------------------------------------------------------------
// Action items → tasks
// ---------------------------------------------------------------------------

export interface MeetingActionPatch {
  text?: string
  assigneePersonId?: string | null
  dueDate?: string | null
  status?: 'open' | 'dismissed'
}

export async function updateMeetingAction(actionId: string, patch: MeetingActionPatch): Promise<Result> {
  const supabase = await createClient()
  const row: Record<string, unknown> = {}
  if (patch.text !== undefined) {
    const text = patch.text.trim()
    if (!text) return { error: 'An action needs some wording.' }
    row.text = text.slice(0, 1000)
  }
  if (patch.assigneePersonId !== undefined) row.assignee_person_id = patch.assigneePersonId || null
  if (patch.dueDate !== undefined) {
    if (patch.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(patch.dueDate)) return { error: 'Due date must be a date.' }
    row.due_date = patch.dueDate || null
  }
  if (patch.status !== undefined) row.status = patch.status
  const { data, error } = await supabase
    .from('meeting_actions')
    .update(row)
    .eq('id', actionId)
    .neq('status', 'created')
    .select('meeting_id')
    .maybeSingle()
  if (error) return { error: error.message }
  if (data?.meeting_id) revalidate(data.meeting_id as string)
  return {}
}

/**
 * Turn the chosen open actions into tasks on the live board, filed on the
 * meeting's project and engagement, and mark each action as created.
 */
export async function createTasksFromMeetingActions(
  meetingId: string,
  actionIds: string[]
): Promise<Result & { created?: number }> {
  if (actionIds.length === 0) return { error: 'Tick at least one action.' }
  const supabase = await createClient()
  const [{ data: meeting, error: meetingError }, { data: actions, error: actionsError }, { data: auth }] = await Promise.all([
    supabase.from('meetings').select('id, title, meeting_date, engagement_id, project_id').eq('id', meetingId).maybeSingle(),
    supabase
      .from('meeting_actions')
      .select('id, text, owner_text, due_text, due_date, assignee_person_id, status, position')
      .eq('meeting_id', meetingId)
      .in('id', actionIds)
      .eq('status', 'open')
      .order('position'),
    supabase.auth.getUser(),
  ])
  if (meetingError || !meeting) return { error: meetingError?.message ?? 'Meeting not found' }
  if (actionsError) return { error: actionsError.message }
  if (!actions || actions.length === 0) return { error: 'Those actions have already been dealt with.' }

  let reporter: string | null = null
  if (auth.user) {
    const { data: me } = await supabase.from('people').select('id').eq('auth_user_id', auth.user.id).maybeSingle()
    reporter = (me?.id as string | undefined) ?? null
  }

  let position = 1
  if (meeting.project_id) {
    const { data: last } = await supabase
      .from('engagement_tasks')
      .select('position')
      .eq('project_id', meeting.project_id)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle()
    position = Number(last?.position ?? 0) + 1
  }

  const day = meeting.meeting_date
    ? new Date(meeting.meeting_date as string).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })
    : null
  let created = 0
  for (const action of actions) {
    const description = [
      `From meeting: ${meeting.title || 'Untitled meeting'}${day ? ` (${day})` : ''}`,
      `/crm/meetings/${meetingId}`,
      action.owner_text && !action.assignee_person_id ? `Owner: ${action.owner_text}` : null,
      action.due_text && !action.due_date ? `Due: ${action.due_text}` : null,
    ]
      .filter(Boolean)
      .join('\n')
    const { data: task, error } = await supabase
      .from('engagement_tasks')
      .insert({
        title: action.text,
        description,
        engagement_id: meeting.engagement_id,
        project_id: meeting.project_id,
        assignee_person_id: action.assignee_person_id,
        reporter_person_id: reporter,
        due_date: action.due_date,
        status: 'backlog',
        priority: 'normal',
        labels: ['meeting'],
        position: position++,
        created_by: auth.user?.id ?? null,
      })
      .select('id')
      .single()
    if (error) return { error: `${created} created, then: ${error.message}`, created }
    await supabase.from('meeting_actions').update({ status: 'created', task_id: task.id }).eq('id', action.id)
    created++
  }

  revalidate(meetingId)
  revalidatePath('/crm/meetings')
  revalidatePath('/tasks')
  return { created }
}

export interface MeetingPanelData {
  meeting: MeetingWithRelations
  actions: Array<MeetingAction & { taskHref: string | null }>
  people: Array<{ id: string; name: string }>
  /** Attendee email (lower case) to contact, for linking chips. */
  contactsByEmail: Record<string, { id: string; name: string }>
  calendarLink: string | null
}

/**
 * Everything the meeting slide-over on contact and account pages shows: the
 * full notes, transcript, actions and links. Runs as the signed-in user, so
 * RLS decides what a team seat may open.
 */
export async function getMeetingPanel(meetingId: string): Promise<{ data?: MeetingPanelData; error?: string }> {
  const supabase = await createClient()
  const meeting = await getMeeting(meetingId, supabase).catch(() => null)
  if (!meeting) return { error: 'This meeting could not be found.' }

  const [actions, { data: peopleRows }, { data: contactRows }, { data: event }] = await Promise.all([
    listMeetingActions(meetingId, supabase).catch(() => [] as MeetingAction[]),
    supabase.from('people').select('id, full_name').eq('is_active', true).order('full_name'),
    meeting.contactIds.length
      ? supabase.from('contacts').select('id, name, email').in('id', meeting.contactIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string; email: string | null }> }),
    meeting.calendar_event_id
      ? supabase.from('calendar_events').select('html_link').eq('id', meeting.calendar_event_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const contactsByEmail: Record<string, { id: string; name: string }> = {}
  for (const c of (contactRows ?? []) as Array<{ id: string; name: string; email: string | null }>) {
    if (c.email) contactsByEmail[c.email.trim().toLowerCase()] = { id: c.id, name: c.name }
  }

  return {
    data: {
      meeting,
      actions: actions.map((a) => ({
        ...a,
        taskHref: a.task_id && meeting.project_id ? `/projects/records/${meeting.project_id}/tasks/${a.task_id}` : null,
      })),
      people: ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map((p) => ({ id: p.id, name: p.full_name })),
      contactsByEmail,
      calendarLink: ((event as { html_link?: string | null } | null)?.html_link as string | null | undefined) ?? null,
    },
  }
}
