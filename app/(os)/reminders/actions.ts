'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { FOLLOW_UP_LABEL, londonKeyOf } from '@/lib/tasks/reminders'

/**
 * Follow-up reminders. A reminder is a task on the one task list with
 * remind_at set, linked to a contact or account. It shows on /tasks, the
 * contact or account page and the dashboard like any other task, and the
 * /api/cron/reminders job sends a browser notification when it comes due.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function revalidate(link: { contactId?: string | null; accountId?: string | null }, taskId?: string) {
  revalidatePath('/tasks')
  revalidatePath('/dashboard')
  if (taskId) revalidatePath(`/my-work/${taskId}`)
  if (link.contactId) revalidatePath(`/crm/contacts/${link.contactId}`)
  if (link.accountId) revalidatePath(`/crm/accounts/${link.accountId}`)
}

function parseWhen(remindAt: string): Date | null {
  const d = new Date(remindAt)
  return Number.isNaN(d.getTime()) ? null : d
}

export interface CreateReminderInput {
  title: string
  remindAt: string
  contactId?: string | null
  accountId?: string | null
  note?: string | null
}

export async function createReminder(input: CreateReminderInput): Promise<{ id?: string; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const profile = await getCurrentProfile(supabase)
  if (!profile?.person_id) return { error: 'Your login has no linked person record. Ask an admin to link one.' }
  const title = input.title?.trim()
  if (!title) return { error: 'Say what to follow up on' }
  const when = parseWhen(input.remindAt)
  if (!when) return { error: 'Pick a time' }
  if (input.contactId && !UUID_RE.test(input.contactId)) return { error: 'Invalid contact' }
  if (input.accountId && !UUID_RE.test(input.accountId)) return { error: 'Invalid account' }

  // A contact's reminder also files under their account.
  let accountId = input.accountId || null
  if (!accountId && input.contactId) {
    const { data } = await supabase.from('contacts').select('account_id').eq('id', input.contactId).maybeSingle()
    accountId = (data?.account_id as string | null | undefined) ?? null
  }

  const { data, error } = await supabase
    .from('engagement_tasks')
    .insert({
      title: title.slice(0, 200),
      description: input.note?.trim() || null,
      // A reminder you set is yours.
      assignee_person_id: profile.person_id,
      reporter_person_id: profile.person_id,
      priority: 'normal',
      due_date: londonKeyOf(when),
      remind_at: when.toISOString(),
      labels: [FOLLOW_UP_LABEL],
      contact_id: input.contactId || null,
      account_id: accountId,
      created_by: user.id,
    })
    .select('id')
    .single()
  if (error) {
    if (/remind_at/.test(error.message)) return { error: 'Reminders need the new SQL run first (crm_reminders).' }
    return { error: error.message }
  }
  revalidate({ contactId: input.contactId, accountId }, data.id as string)
  return { id: data.id as string }
}

/** Move a reminder to a new time (snooze), or clear it with null. */
export async function setReminder(taskId: string, remindAt: string | null): Promise<{ error?: string }> {
  if (!UUID_RE.test(taskId)) return { error: 'Invalid task' }
  const supabase = await createClient()
  const update: Record<string, unknown> = { reminded_at: null }
  if (remindAt) {
    const when = parseWhen(remindAt)
    if (!when) return { error: 'Pick a time' }
    update.remind_at = when.toISOString()
    update.due_date = londonKeyOf(when)
    // Snoozing a finished or cancelled one brings it back.
    const { data: cur } = await supabase.from('engagement_tasks').select('status').eq('id', taskId).maybeSingle()
    if (cur && (cur.status === 'done' || cur.status === 'cancelled')) update.status = 'backlog'
  } else {
    update.remind_at = null
  }
  const { data, error } = await supabase
    .from('engagement_tasks')
    .update(update)
    .eq('id', taskId)
    .select('contact_id, account_id')
    .single()
  if (error) return { error: error.message }
  revalidate({ contactId: data?.contact_id as string | null, accountId: data?.account_id as string | null }, taskId)
  return {}
}
