/**
 * The one definition of "unread in the inbox", shared by the sidebar badge
 * (server, getUnreadMailCount) and the Inbox page header (client, InboxClient,
 * via the thread flags listThreads builds).
 *
 * Gmail semantics: trashing one message does not trash its thread. A thread
 * is in Trash only when every message is; otherwise its state comes from its
 * live (untrashed) messages. It counts when a live message is unread and a
 * live message carries INBOX.
 */
export function isUnreadInboxThread(t: { is_unread: boolean; in_inbox: boolean; in_trash?: boolean }): boolean {
  return t.is_unread && t.in_inbox && !t.in_trash
}

type LabelRow = { gmail_thread_id: string | null; is_unread: boolean | null; labels: string[] | null }

/** Server side: count threads from raw email_logs rows (every message of each thread). */
export function countUnreadInboxThreads(rows: LabelRow[]): number {
  const state = new Map<string, { unread: boolean; inbox: boolean }>()
  for (const r of rows) {
    if (!r.gmail_thread_id) continue
    const labels = r.labels ?? []
    if (labels.includes('TRASH')) continue
    const s = state.get(r.gmail_thread_id) ?? { unread: false, inbox: false }
    if (r.is_unread) s.unread = true
    if (labels.includes('INBOX')) s.inbox = true
    state.set(r.gmail_thread_id, s)
  }
  let count = 0
  for (const s of state.values()) if (isUnreadInboxThread({ is_unread: s.unread, in_inbox: s.inbox })) count++
  return count
}

/**
 * Browser event the Inbox fires whenever its unread count changes, so the
 * sidebar badge (rendered once by the OS layout, which Next keeps across
 * client navigations) never shows a stale number.
 */
export const MAIL_UNREAD_EVENT = 'trailhead:mail-unread'
export type MailUnreadEventDetail = { count: number }
