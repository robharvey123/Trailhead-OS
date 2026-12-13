import { createClient } from '@/lib/supabase/server'
import { countUnreadInboxThreads } from '@/lib/mail/unread-count'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

/**
 * Count of tasks assigned to this person that are "unread": no read-state row,
 * or the cursor predates the task's last update (assignment / comment / change
 * all bump updated_at). RLS lets a person read their own assigned tasks + own
 * read-state, so this is safe to call for the current user.
 */
export async function getUnreadTaskCount(personId: string, client?: SupabaseClient): Promise<number> {
  if (!personId) return 0
  const supabase = client ?? (await createClient())

  const [{ data: tasks }, { data: reads }] = await Promise.all([
    supabase.from('engagement_tasks').select('id, updated_at').eq('assignee_person_id', personId),
    supabase.from('engagement_task_read_state').select('task_id, last_read_at').eq('person_id', personId),
  ])

  const readAt = new Map<string, string>((reads ?? []).map((r) => [r.task_id as string, r.last_read_at as string]))
  let count = 0
  for (const t of tasks ?? []) {
    const last = readAt.get(t.id as string)
    if (!last || new Date(last) < new Date(t.updated_at as string)) count++
  }
  return count
}

/**
 * Count of unread inbox threads, defined exactly as the Inbox page header
 * counts them (see listThreads in lib/db/inbox.ts and the `unread` count in
 * InboxClient): a thread counts when one of its messages is unread, one
 * carries INBOX, and none carries TRASH. Scoped to the caller's own mailbox
 * plus legacy rows with no owner, like the Inbox page. email_logs is admin
 * only under RLS, so non-admins get 0.
 *
 * Before 2026-12-13 this counted any unread INBOX message in any mailbox and
 * ignored trashed threads, so the sidebar could say 1 while the Inbox said 0.
 */
export async function getUnreadMailCount(client?: SupabaseClient, userId?: string): Promise<number> {
  const supabase = client ?? (await createClient())
  const uid = userId ?? (await supabase.auth.getUser()).data.user?.id
  if (!uid) return 0
  const mine = `mailbox_user_id.eq.${uid},mailbox_user_id.is.null`

  const { data: unread, error } = await supabase
    .from('email_logs')
    .select('gmail_thread_id, labels')
    .eq('is_unread', true)
    .or(mine)
  if (error) throw new Error(error.message)

  const threadIds = new Set<string>()
  for (const r of unread ?? []) {
    if (r.gmail_thread_id) threadIds.add(r.gmail_thread_id as string)
  }
  if (threadIds.size === 0) return 0

  // Thread state comes from every message, not just the unread ones: INBOX can
  // sit on a read reply and TRASH on any message. Pull labels for all of them.
  const { data: rows, error: rowsError } = await supabase
    .from('email_logs')
    .select('gmail_thread_id, labels')
    .in('gmail_thread_id', Array.from(threadIds))
    .or(mine)
  if (rowsError) throw new Error(rowsError.message)

  return countUnreadInboxThreads(threadIds, (rows ?? []) as Array<{ gmail_thread_id: string | null; labels: string[] | null }>)
}
