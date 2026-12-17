import { createClient } from '@/lib/supabase/server'
import { modifyThread } from '@/lib/google/gmail'
import type { EmailLog, EmailThread, EmailMatchMethod } from '@/lib/types'
import { openStatusOf } from '@/lib/email/open-status'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

async function getSupabase(client?: SupabaseClient) {
  return client ?? createClient()
}

export type InboxFolder = 'inbox' | 'unread' | 'all' | 'starred' | 'unmatched' | 'sent' | 'archived' | 'trash'

// The thread list never shows bodies; leaving them out keeps an 800-row list
// query small (bodies are often 50 to 200 KB of HTML each).
const LIST_SELECT =
  'id, gmail_message_id, gmail_thread_id, account_id, contact_id, direction, from_address, from_name, to_addresses, cc_addresses, subject, snippet, is_unread, is_starred, labels, attachments, match_method, received_at, sent_at, created_at, account:accounts(id,name), contact:contacts(id,name)'

const SELECT =
  'id, gmail_message_id, gmail_thread_id, account_id, contact_id, direction, from_address, from_name, to_addresses, cc_addresses, bcc_addresses, subject, snippet, body_html, body_text, is_unread, is_starred, labels, attachments, match_method, received_at, sent_at, created_at, account:accounts(id,name), contact:contacts(id,name)'

// Open-tracking columns arrive with 20261217220000_email_open_tracking.sql.
// Until that has run, queries retry without them.
const TRACK_COLS = ', tracked, open_count, first_opened_at, last_opened_at, opens_maybe_automatic'
const isTrackColError = (msg: string | undefined) => /tracked|open_count|opened_at|opens_maybe_automatic/.test(msg ?? '')

type Row = EmailLog & { account?: { id: string; name: string } | null; contact?: { id: string; name: string } | null }

const BULK_CATEGORIES = ['CATEGORY_UPDATES', 'CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS']

function tsOf(r: Row): string {
  return r.received_at || r.sent_at || r.created_at
}

export async function listThreads(
  opts: {
    folder?: InboxFolder
    accountId?: string
    contactId?: string
    search?: string
    /** Only this person's mailbox (the Inbox page). CRM pages leave it unset. */
    mailboxUserId?: string
    /** With mailboxUserId: also rows with no mailbox owner (the owner's shared mail). */
    includeShared?: boolean
  } = {},
  client?: SupabaseClient
): Promise<EmailThread[]> {
  const supabase = await getSupabase(client)
  // Newest mail by message date. message_at arrives with
  // 20261207150000_gmail_sync_state.sql; until then fall back to ingest order.
  const run = (orderBy: 'message_at' | 'created_at', withTracking = true) => {
    let query = supabase.from('email_logs').select(withTracking ? LIST_SELECT + TRACK_COLS : LIST_SELECT).order(orderBy, { ascending: false }).limit(800)

    // SQL pre-filter only for non-label folders. inbox/archived/unread/sent depend
    // on per-thread state, so they're filtered after grouping (below). In
    // particular 'sent' means "the thread has an outbound message" (has_outbound),
    // not "this row is outbound" — so it must be a post-group filter to match the
    // client-side definition.
    switch (opts.folder) {
      case 'starred': query = query.eq('is_starred', true); break
      case 'unmatched': query = query.is('account_id', null); break
      default: break
    }
    if (opts.mailboxUserId) {
      query = opts.includeShared
        ? query.or(`mailbox_user_id.eq.${opts.mailboxUserId},mailbox_user_id.is.null`)
        : query.eq('mailbox_user_id', opts.mailboxUserId)
    }
    if (opts.accountId) query = query.eq('account_id', opts.accountId)
    if (opts.contactId) query = query.eq('contact_id', opts.contactId)
    if (opts.search) {
      // Match across the headline text columns. Sanitise chars that would break
      // PostgREST's or() grammar (commas/parens); body_text is intentionally
      // excluded — too heavy for ilike (full-body search is a later brief).
      const s = opts.search.replace(/[,()]/g, ' ').trim()
      if (s) {
        query = query.or(
          `subject.ilike.%${s}%,from_name.ilike.%${s}%,from_address.ilike.%${s}%,snippet.ilike.%${s}%`
        )
      }
    }
    return query
  }

  let { data, error } = await run('message_at')
  if (error && isTrackColError(error.message)) ({ data, error } = await run('message_at', false))
  if (error && /message_at/.test(error.message ?? '')) ({ data, error } = await run('created_at', false))
  if (error) throw new Error(error.message || 'Failed to load threads')
  const rows = (data ?? []) as unknown as Row[]

  const byThread = new Map<string, Row[]>()
  for (const r of rows) {
    const key = r.gmail_thread_id || r.id
    ;(byThread.get(key) ?? byThread.set(key, []).get(key)!).push(r)
  }

  const threads: EmailThread[] = []
  for (const [key, msgs] of byThread) {
    msgs.sort((a, b) => tsOf(b).localeCompare(tsOf(a)))
    const latest = msgs[0]
    const lastInbound = msgs.find((m) => m.direction === 'inbound')
    const account = msgs.find((m) => m.account)?.account ?? null
    const contact = msgs.find((m) => m.contact)?.contact ?? null
    // Gmail semantics: trashing one message does not trash the thread. A
    // thread is in Trash only when every message is trashed; otherwise its
    // state comes from the messages that are still live. (Counting any one
    // trashed message hid a whole thread of new unread mail from the Inbox.)
    const isTrashed = (m: Row) => (m.labels ?? []).includes('TRASH')
    const inTrash = msgs.every(isTrashed)
    const live = inTrash ? msgs : msgs.filter((m) => !isTrashed(m))
    // A thread is "in inbox" if any live message still carries the INBOX label.
    const inInbox = live.some((m) => (m.labels ?? []).includes('INBOX'))
    const hasAttachments = msgs.some((m) => (m.attachments ?? []).length > 0)
    // Open status of the newest tracked email we sent in the thread.
    const lastTracked = msgs.find((m) => m.direction === 'outbound' && m.tracked)
    threads.push({
      gmail_thread_id: key,
      account_id: account?.id ?? latest.account_id ?? null,
      account_name: account?.name ?? null,
      contact_id: contact?.id ?? latest.contact_id ?? null,
      contact_name: contact?.name ?? null,
      subject: latest.subject || '(no subject)',
      snippet: latest.snippet || '',
      // Name the other party: the latest sender who isn't us, else who we wrote to.
      from_name: lastInbound
        ? lastInbound.from_name || lastInbound.from_address
        : `To: ${latest.to_addresses?.[0] ?? latest.from_address}`,
      from_address: lastInbound?.from_address ?? latest.from_address,
      last_at: tsOf(latest),
      message_count: msgs.length,
      is_unread: live.some((m) => m.is_unread),
      is_starred: msgs.some((m) => m.is_starred),
      in_inbox: inInbox,
      match_method: (latest.match_method as EmailMatchMethod) ?? null,
      has_attachments: hasAttachments,
      has_outbound: msgs.some((m) => m.direction === 'outbound'),
      in_trash: inTrash,
      open_status: lastTracked ? openStatusOf(lastTracked) : null,
      last_opened_at: lastTracked?.last_opened_at ?? null,
      is_update:
        !account &&
        !latest.account_id &&
        !msgs.some((m) => m.direction === 'outbound') &&
        msgs.some((m) => (m.labels ?? []).some((l) => BULK_CATEGORIES.includes(l))),
    })
  }

  // Per-thread label folders. Trash is its own world: it shows only trashed
  // threads, and every other folder excludes them.
  let result = threads
  if (opts.folder === 'trash') {
    result = result.filter((t) => t.in_trash)
  } else {
    result = result.filter((t) => !t.in_trash)
    if (opts.folder === 'inbox') result = result.filter((t) => t.in_inbox)
    else if (opts.folder === 'archived') result = result.filter((t) => !t.in_inbox)
    else if (opts.folder === 'unread') result = result.filter((t) => t.is_unread && t.in_inbox)
    else if (opts.folder === 'sent') result = result.filter((t) => t.has_outbound)
  }

  result.sort((a, b) => b.last_at.localeCompare(a.last_at))
  return result
}

export async function getThreadMessages(threadId: string, client?: SupabaseClient): Promise<Row[]> {
  const supabase = await getSupabase(client)
  const run = (withTracking: boolean) =>
    supabase.from('email_logs').select(withTracking ? SELECT + TRACK_COLS : SELECT).eq('gmail_thread_id', threadId)
  let { data, error } = await run(true)
  if (error && isTrackColError(error.message)) ({ data, error } = await run(false))
  if (error) throw new Error(error.message || 'Failed to load thread')
  const rows = (data ?? []) as unknown as Row[]
  return rows.sort((a, b) => tsOf(a).localeCompare(tsOf(b)))
}

/**
 * Apply label add/remove to every message in a thread locally, optionally also
 * setting a column (e.g. is_unread). Kept in sync with Gmail by callers. Reads
 * each row's labels and rewrites — avoids duplicate labels and needs no RPC.
 */
async function applyThreadLabels(
  threadId: string,
  mods: { add?: string[]; remove?: string[] },
  extra: Record<string, unknown>,
  supabase: SupabaseClient
): Promise<void> {
  const { data: rows } = await supabase.from('email_logs').select('id, labels').eq('gmail_thread_id', threadId)
  for (const r of (rows ?? []) as Array<{ id: string; labels: string[] | null }>) {
    let labels = (r.labels ?? []).filter((l) => !(mods.remove ?? []).includes(l))
    for (const a of mods.add ?? []) if (!labels.includes(a)) labels = [...labels, a]
    const { error } = await supabase.from('email_logs').update({ labels, ...extra }).eq('id', r.id)
    if (error) throw new Error(error.message || 'Failed to update thread labels')
  }
}

export async function setThreadRead(threadId: string, isUnread: boolean, client?: SupabaseClient): Promise<void> {
  // Gmail first — if it fails we don't lie to the user by updating local state.
  await modifyThread(threadId, isUnread ? { addLabelIds: ['UNREAD'] } : { removeLabelIds: ['UNREAD'] })
  const supabase = await getSupabase(client)
  await applyThreadLabels(threadId, isUnread ? { add: ['UNREAD'] } : { remove: ['UNREAD'] }, { is_unread: isUnread }, supabase)
}

export async function archiveThread(threadId: string, client?: SupabaseClient): Promise<void> {
  await modifyThread(threadId, { removeLabelIds: ['INBOX'] })
  const supabase = await getSupabase(client)
  await applyThreadLabels(threadId, { remove: ['INBOX'] }, {}, supabase)
}

export async function unarchiveThread(threadId: string, client?: SupabaseClient): Promise<void> {
  await modifyThread(threadId, { addLabelIds: ['INBOX'] })
  const supabase = await getSupabase(client)
  await applyThreadLabels(threadId, { add: ['INBOX'] }, {}, supabase)
}

export async function trashThread(threadId: string, client?: SupabaseClient): Promise<void> {
  await modifyThread(threadId, { addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] })
  const supabase = await getSupabase(client)
  await applyThreadLabels(threadId, { add: ['TRASH'], remove: ['INBOX'] }, {}, supabase)
}

export async function untrashThread(threadId: string, client?: SupabaseClient): Promise<void> {
  await modifyThread(threadId, { addLabelIds: ['INBOX'], removeLabelIds: ['TRASH'] })
  const supabase = await getSupabase(client)
  await applyThreadLabels(threadId, { add: ['INBOX'], remove: ['TRASH'] }, {}, supabase)
}

export async function setThreadStarred(threadId: string, isStarred: boolean, client?: SupabaseClient): Promise<void> {
  const supabase = await getSupabase(client)
  const { error } = await supabase.from('email_logs').update({ is_starred: isStarred }).eq('gmail_thread_id', threadId)
  if (error) throw new Error(error.message || 'Failed to star thread')
}

// Link a thread to an account and, optionally, a specific contact. A contact
// without an account borrows its account so the two never drift apart; passing
// contactId === null clears the contact while keeping the account.
export async function linkThread(
  threadId: string,
  accountId: string,
  contactId?: string | null,
  client?: SupabaseClient,
): Promise<void> {
  const supabase = await getSupabase(client)
  const patch: { account_id: string; match_method: 'manual'; contact_id?: string | null } = {
    account_id: accountId,
    match_method: 'manual',
  }
  if (contactId !== undefined) patch.contact_id = contactId
  const { error } = await supabase.from('email_logs').update(patch).eq('gmail_thread_id', threadId)
  if (error) throw new Error(error.message || 'Failed to link thread')
}

export async function unlinkThread(threadId: string, client?: SupabaseClient): Promise<void> {
  const supabase = await getSupabase(client)
  const { error } = await supabase
    .from('email_logs')
    .update({ account_id: null, contact_id: null, match_method: 'unmatched' })
    .eq('gmail_thread_id', threadId)
  if (error) throw new Error(error.message || 'Failed to unlink thread')
}
