/**
 * The one definition of "unread in the inbox", shared by the sidebar badge
 * (server, getUnreadMailCount) and the Inbox page header (client, InboxClient).
 * A thread counts when one of its messages is unread, one carries INBOX, and
 * none carries TRASH.
 */
export function isUnreadInboxThread(t: { is_unread: boolean; in_inbox: boolean; in_trash?: boolean }): boolean {
  return t.is_unread && t.in_inbox && !t.in_trash
}

/** Server side: count threads from raw email_logs label rows. */
export function countUnreadInboxThreads(
  unreadThreadIds: Set<string>,
  rows: Array<{ gmail_thread_id: string | null; labels: string[] | null }>
): number {
  const inInbox = new Set<string>()
  const inTrash = new Set<string>()
  for (const r of rows) {
    if (!r.gmail_thread_id) continue
    const labels = r.labels ?? []
    if (labels.includes('INBOX')) inInbox.add(r.gmail_thread_id)
    if (labels.includes('TRASH')) inTrash.add(r.gmail_thread_id)
  }
  let count = 0
  for (const id of unreadThreadIds) {
    if (isUnreadInboxThread({ is_unread: true, in_inbox: inInbox.has(id), in_trash: inTrash.has(id) })) count++
  }
  return count
}

/**
 * Browser event the Inbox fires whenever its unread count changes, so the
 * sidebar badge (rendered once by the OS layout, which Next keeps across
 * client navigations) never shows a stale number.
 */
export const MAIL_UNREAD_EVENT = 'trailhead:mail-unread'
export type MailUnreadEventDetail = { count: number }
