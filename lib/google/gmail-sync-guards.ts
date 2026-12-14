/**
 * Pure rules for the Gmail sync, kept apart from the Gmail and Supabase calls
 * so they can be unit tested.
 */

/**
 * Most messages one run may take out of the inbox because Gmail said "not
 * found". A real deletion in Mac Mail or on the phone is a handful at a time;
 * hundreds at once means the sync is asking the wrong mailbox (14 Dec 2026: a
 * second Google account trashed the whole inbox). Above this, nothing is
 * marked gone and an alert goes out instead.
 */
export const MAX_GONE_PER_RUN = 25

export function goneLimitExceeded(goneCount: number, checkedCount: number): boolean {
  if (goneCount <= 5) return false
  return goneCount > MAX_GONE_PER_RUN || goneCount > checkedCount * 0.5
}

/** A message's labels with the inbox/unread flags removed and Trash added. */
export function goneLabels(labels: string[]): string[] {
  return [...labels.filter((l) => l !== 'INBOX' && l !== 'UNREAD' && l !== 'TRASH'), 'TRASH']
}

/** How long a stored message may go without its labels being re-checked against Gmail. */
export const LABEL_RECHECK_MS = 24 * 60 * 60 * 1000

/** A mailbox whose last clean sync is older than this is reported as stalled. */
export const STALL_MS = 30 * 60 * 1000

export function isStalled(syncedAt: string | null | undefined, now = Date.now()): boolean {
  if (!syncedAt) return false
  const t = Date.parse(syncedAt)
  return Number.isFinite(t) && now - t > STALL_MS
}

interface TokenLike {
  id: string
  user_id?: string | null
  created_at: string
  mail_sync?: boolean | null
}

/**
 * Which connections sync mail. One mailbox per person: their earliest
 * connection, unless they have switched it off or picked another. Extra
 * accounts connected for calendars (Calendar > Integrations) stay calendar-only,
 * so two mailboxes never write into, or reconcile against, the same inbox.
 */
export function mailSyncTokens<T extends TokenLike>(tokens: T[]): T[] {
  const byUser = new Map<string, T[]>()
  for (const t of tokens) {
    const key = t.user_id ?? '__legacy__'
    byUser.set(key, [...(byUser.get(key) ?? []), t])
  }
  const out: T[] = []
  for (const list of byUser.values()) {
    const enabled = list.filter((t) => t.mail_sync !== false).sort((a, b) => a.created_at.localeCompare(b.created_at))
    if (enabled[0]) out.push(enabled[0])
  }
  return out
}
