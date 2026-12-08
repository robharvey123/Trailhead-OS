import { google, type gmail_v1 } from 'googleapis'
import { createClient } from '@/lib/supabase/service'
import type { GoogleTokens } from '@/lib/types'
import { getAuthenticatedClientForToken, isInvalidGrant, markTokenNeedsReconnect } from './oauth'
import { currentMailboxTokenId, getOwnerToken } from './mailbox'
import { extractBodies, collectAttachments } from './gmail'
import { buildAutolinkMaps, determineLink, parseAddress, parseAddressList } from './autolink'
import { applyInboundApprovalReplies } from '@/lib/db/approvals'
import { dispatchNewMailPush, type NewMailPushItem } from '@/lib/push/email'

export interface SyncResult {
  /** 'history' = incremental from the stored cursor; 'window' = date-window scan. */
  mode: 'history' | 'window'
  scanned: number
  inserted: number
  skipped: number
  /** Already-ingested messages whose read/star/label state was refreshed this run. */
  updated: number
  /** Messages still to fetch when the run hit its time budget; the next run carries on. */
  remaining: number
  /** Set when the Google account's refresh token is dead — sync did nothing; reconnect needed. */
  reconnectRequired?: boolean
}

type SyncState = Pick<GoogleTokens, 'id'> & {
  gmail_history_id?: string | null
  gmail_synced_at?: string | null
}

type Supabase = ReturnType<typeof createClient>

/** Gmail calls in flight at once. Gmail's per-user quota is 250 units/s; a full get is 5. */
const CONCURRENCY = 8
/** Overlap with the last good sync, so a message delivered late is not missed. */
const WATERMARK_OVERLAP_MS = 6 * 60 * 60 * 1000

/** Order-insensitive equality for a message's label array. */
function labelsEqual(a: string[] | null | undefined, b: string[]): boolean {
  const left = [...(a ?? [])].sort()
  const right = [...b].sort()
  if (left.length !== right.length) return false
  return left.every((v, i) => v === right[i])
}

/** Run `fn` over `items` with bounded concurrency, stopping new work after `deadline`. */
async function mapPool<T>(items: T[], deadline: number, fn: (item: T) => Promise<void>): Promise<number> {
  let next = 0
  let done = 0
  async function worker() {
    while (next < items.length && Date.now() < deadline) {
      const item = items[next++]
      await fn(item)
      done++
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  return done
}

function isHistoryExpired(err: unknown): boolean {
  const e = err as { code?: number; status?: number; response?: { status?: number } }
  return e?.code === 404 || e?.status === 404 || e?.response?.status === 404
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Save the sync cursor. The columns arrive with 20261207150000_gmail_sync_state.sql;
 * until that runs the update fails and sync falls back to the date window, so a
 * failure here is logged, never thrown.
 */
async function saveState(supabase: Supabase, tokenId: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('google_tokens').update(patch).eq('id', tokenId)
  if (error) console.error('[gmail-sync] could not save sync state:', error.message)
}

/**
 * Message ids matching a Gmail query (newest first), paginated. Trash is
 * included when asked, so mail deleted elsewhere (Mac Mail, phone) still gets
 * its state refreshed here instead of sitting unread in the inbox.
 */
async function listIds(gmail: gmail_v1.Gmail, q: string, max: number, includeSpamTrash = false): Promise<string[]> {
  const ids: string[] = []
  let pageToken: string | undefined
  do {
    const res = await gmail.users.messages.list({ userId: 'me', q, maxResults: 500, pageToken, includeSpamTrash })
    for (const m of res.data.messages ?? []) if (m.id) ids.push(m.id)
    pageToken = res.data.nextPageToken ?? undefined
  } while (pageToken && ids.length < max)
  return ids.slice(0, max)
}

interface HistoryDelta {
  added: string[]
  labels: Map<string, string[]>
  deleted: string[]
  historyId: string | null
}

/** Everything that changed since `startHistoryId`. Throws a 404 when the cursor is too old. */
async function listHistory(gmail: gmail_v1.Gmail, startHistoryId: string): Promise<HistoryDelta> {
  const added = new Set<string>()
  const labels = new Map<string, string[]>()
  const deleted = new Set<string>()
  let historyId: string | null = null
  let pageToken: string | undefined
  do {
    const res = await gmail.users.history.list({
      userId: 'me',
      startHistoryId,
      historyTypes: ['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved'],
      maxResults: 500,
      pageToken,
    })
    historyId = res.data.historyId ?? historyId
    for (const h of res.data.history ?? []) {
      for (const a of h.messagesAdded ?? []) {
        const m = a.message
        if (!m?.id) continue
        const l = m.labelIds ?? []
        if (l.includes('DRAFT') || l.includes('SPAM') || l.includes('CHAT')) continue
        added.add(m.id)
        deleted.delete(m.id)
      }
      for (const c of [...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) {
        const m = c.message
        // labelIds on a label change is the message's full set after the change.
        if (m?.id && m.labelIds) labels.set(m.id, m.labelIds)
      }
      for (const d of h.messagesDeleted ?? []) {
        if (d.message?.id) {
          deleted.add(d.message.id)
          added.delete(d.message.id)
        }
      }
    }
    pageToken = res.data.nextPageToken ?? undefined
  } while (pageToken)
  return { added: [...added], labels, deleted: [...deleted], historyId }
}

/**
 * Sync the connected Gmail mailbox into email_logs.
 *
 * Normal runs are incremental: Gmail's history API returns only what changed
 * since the stored cursor (new mail, read/archive/star changes, deletions), so a
 * run costs a handful of calls. A window scan is used when there is no cursor
 * yet, the cursor has expired (Gmail keeps about a week), or a backfill is asked
 * for. The window starts at the last successful sync (less an overlap), so mail
 * that arrived while Google was disconnected is caught up rather than skipped.
 *
 * Each run stops starting new work at `budgetMs`; whatever is left is picked up
 * next run, because the cursor only moves forward when a run finishes cleanly.
 */
export async function syncMailbox({
  sinceDays = 7,
  max = 2000,
  notify = false,
  backfill = false,
  budgetMs = 45_000,
  tokenId,
}: {
  /** Which connection to sync. Default: the one the request runs under, else the owner's. */
  tokenId?: string
  /** Window to scan when there is no usable cursor or last-sync time. */
  sinceDays?: number
  max?: number
  notify?: boolean
  /** Force a window scan of `sinceDays`, ignoring the cursor (the Backfill button). */
  backfill?: boolean
  budgetMs?: number
} = {}): Promise<SyncResult> {
  const startedAt = Date.now()
  const deadline = startedAt + budgetMs
  const supabase = createClient()

  // Every connection's address counts as "us" for contact auto-linking, so
  // mail between Rob, Fran and Freddie never creates or links contacts.
  const { data: tokenRows, error: tokenErr } = await supabase.from('google_tokens').select('*')
  if (tokenErr) throw new Error(tokenErr.message || 'Failed to load Google accounts')
  const tokens = (tokenRows ?? []) as Array<GoogleTokens & SyncState>
  const wanted = tokenId ?? currentMailboxTokenId()
  const ownerToken = await getOwnerToken()
  const token = wanted ? tokens.find((t) => t.id === wanted) : tokens.find((t) => t.id === ownerToken?.id)
  if (!token) throw new Error('No Google account connected')
  // Whose mailbox the rows belong to.
  const mailboxUserId = token.user_id ?? null
  const isOwnerMailbox = token.id === ownerToken?.id
  // Reconcile only this mailbox's rows. (Rows with no owner are the owner's
  // legacy mail, backfilled by 20261208140000; new ones are outbound sends.)
  const scopeToMailbox = <Q extends { eq: (c: string, v: string) => Q; is: (c: string, v: null) => Q }>(q: Q): Q =>
    mailboxUserId ? q.eq('mailbox_user_id', mailboxUserId) : q.is('mailbox_user_id', null)

  const selfEmails = tokens.map((t) => t.email).filter(Boolean) as string[]
  // One OAuth client for the whole run: one token lookup, one refresh at most.
  const gmail = google.gmail({ version: 'v1', auth: await getAuthenticatedClientForToken(token) })

  const empty = (mode: SyncResult['mode']): SyncResult => ({ mode, scanned: 0, inserted: 0, skipped: 0, updated: 0, remaining: 0 })

  try {
    // ---- 1. Work out what to fetch -------------------------------------------
    let mode: SyncResult['mode'] = 'window'
    let toCheck: string[] = []
    let labelChanges = new Map<string, string[]>()
    let deletedIds: string[] = []
    let nextHistoryId: string | null = null

    if (token.gmail_history_id && !backfill) {
      try {
        const delta = await listHistory(gmail, token.gmail_history_id)
        mode = 'history'
        toCheck = delta.added
        labelChanges = delta.labels
        deletedIds = delta.deleted
        nextHistoryId = delta.historyId ?? token.gmail_history_id
      } catch (err) {
        if (!isHistoryExpired(err)) throw err
        console.warn('[gmail-sync] history cursor expired, falling back to a window scan')
      }
    }

    if (mode === 'window') {
      // Take the cursor before listing so nothing that lands mid-scan is lost.
      const profile = await gmail.users.getProfile({ userId: 'me' })
      nextHistoryId = profile.data.historyId ?? null
      const floor = startedAt - sinceDays * 86_400_000
      const lastGood = token.gmail_synced_at ? Date.parse(token.gmail_synced_at) - WATERMARK_OVERLAP_MS : NaN
      // Catch-up: from the last good sync when it is older than the default window.
      const afterMs = backfill || Number.isNaN(lastGood) ? floor : Math.min(lastGood, floor)
      toCheck = await listIds(gmail, `after:${Math.floor(afterMs / 1000)} -in:drafts -in:spam`, max, true)
    }

    // ---- 2. Split into new vs already stored ---------------------------------
    const knownIds = [...new Set([...toCheck, ...labelChanges.keys(), ...deletedIds])]
    const stored = new Map<string, { is_unread: boolean; is_starred: boolean; labels: string[] }>()
    for (let i = 0; i < knownIds.length; i += 300) {
      const chunk = knownIds.slice(i, i + 300)
      const { data, error } = await supabase
        .from('email_logs')
        .select('gmail_message_id, is_unread, is_starred, labels')
        .in('gmail_message_id', chunk)
      if (error) throw new Error(error.message)
      for (const r of data ?? []) {
        stored.set(r.gmail_message_id as string, {
          is_unread: r.is_unread as boolean,
          is_starred: r.is_starred as boolean,
          labels: (r.labels as string[] | null) ?? [],
        })
      }
    }
    const toFetch = toCheck.filter((id) => !stored.has(id))

    // ---- 3. Insert new messages ----------------------------------------------
    const [{ data: contacts }, { data: accounts }] = await Promise.all([
      // Archived contacts (merge losers, retired duplicates) must not capture mail.
      supabase.from('contacts').select('id, email, account_id').neq('status', 'archived'),
      // Link-building prospects share domains with outreach targets; never match them.
      supabase.from('accounts').select('id, website, email_contact').eq('record_type', 'sales'),
    ])
    const maps = buildAutolinkMaps(contacts ?? [], accounts ?? [], selfEmails)

    let inserted = 0
    let failed = 0
    const inboundReplies: Array<{ gmail_thread_id: string; body_text: string | null }> = []
    const newInbound: NewMailPushItem[] = []

    const fetched = await mapPool(toFetch, deadline, async (id) => {
      try {
        const { data: msg } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' })
        const labels = msg.labelIds ?? []
        // Already deleted or spam by the time we saw it: nothing to show.
        if (labels.includes('DRAFT') || labels.includes('TRASH') || labels.includes('SPAM')) return
        const headers = msg.payload?.headers ?? []
        const header = (name: string) =>
          headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || ''

        const from = parseAddress(header('From'))
        const to = parseAddressList(header('To'))
        const cc = parseAddressList(header('Cc'))
        const bcc = parseAddressList(header('Bcc'))
        const direction = labels.includes('SENT') ? 'outbound' : 'inbound'
        const { html, text } = extractBodies(msg.payload)
        const attachments = collectAttachments(msg.payload)
        const ts = msg.internalDate ? new Date(Number.parseInt(msg.internalDate, 10)).toISOString() : null
        const link = determineLink([from.email, ...to, ...cc].filter(Boolean), maps)

        const { error } = await supabase.from('email_logs').upsert(
          {
            gmail_message_id: id,
            gmail_thread_id: msg.threadId ?? null,
            mailbox_user_id: mailboxUserId,
            account_id: link.account_id,
            contact_id: link.contact_id,
            match_method: link.method,
            direction,
            from_address: from.email,
            from_name: from.name,
            to_addresses: to,
            cc_addresses: cc,
            bcc_addresses: bcc,
            subject: header('Subject'),
            snippet: msg.snippet?.slice(0, 280) ?? null,
            body_html: html,
            body_text: text,
            is_unread: labels.includes('UNREAD'),
            is_starred: labels.includes('STARRED'),
            labels,
            attachments,
            received_at: direction === 'inbound' ? ts : null,
            sent_at: direction === 'outbound' ? ts : null,
          },
          // A concurrent run (cron + Sync now) may have stored it first.
          { onConflict: 'gmail_message_id', ignoreDuplicates: true }
        )
        if (error) {
          failed++
          console.error(`[gmail-sync] insert ${id} failed:`, error.message)
          return
        }
        inserted++
        if (direction === 'inbound') {
          newInbound.push({ from_name: from.name, from_address: from.email, subject: header('Subject') })
          if (msg.threadId) inboundReplies.push({ gmail_thread_id: msg.threadId, body_text: text })
        }
      } catch (err) {
        if (isInvalidGrant(err)) throw err
        // 404: deleted in Gmail between list and get. Anything else is retried next run.
        if (!isHistoryExpired(err)) {
          failed++
          console.error(`[gmail-sync] fetch ${id} failed:`, errorMessage(err))
        }
      }
    })
    const remaining = toFetch.length - fetched

    // ---- 4. Read / star / archive state on mail we already have --------------
    let updated = 0
    const applyLabels = async (id: string, labelIds: string[]) => {
      const cur = stored.get(id)
      if (!cur) return
      const nextUnread = labelIds.includes('UNREAD')
      const nextStarred = labelIds.includes('STARRED')
      if (cur.is_unread === nextUnread && cur.is_starred === nextStarred && labelsEqual(cur.labels, labelIds)) return
      const { error } = await supabase
        .from('email_logs')
        .update({ is_unread: nextUnread, is_starred: nextStarred, labels: labelIds })
        .eq('gmail_message_id', id)
      if (error) console.error(`[gmail-sync] label update ${id} failed:`, error.message)
      else updated++
    }

    // Gone from Gmail for good: keep the record (CRM history) but take it out of every folder.
    const markGone = async (id: string) => {
      const cur = stored.get(id)
      if (cur && !cur.labels.includes('TRASH')) await applyLabels(id, [...cur.labels.filter((l) => l !== 'INBOX' && l !== 'UNREAD'), 'TRASH'])
    }
    const refreshOne = async (id: string) => {
      try {
        const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'minimal' })
        await applyLabels(id, data.labelIds ?? [])
      } catch (err) {
        if (isInvalidGrant(err)) throw err
        if (isHistoryExpired(err)) await markGone(id) // 404: deleted in Gmail
      }
    }

    if (mode === 'history') {
      // History hands us the full label set after each change: no extra Gmail calls.
      for (const [id, labelIds] of labelChanges) await applyLabels(id, labelIds)
      for (const id of deletedIds) await markGone(id)
    } else {
      // Window scan: compare each stored message's labels, newest first, within the budget.
      const refresh = toCheck.filter((id) => stored.has(id))
      await mapPool(refresh, deadline, refreshOne)
    }

    // ---- 4b. Reconcile: anything we show as unread or in the inbox must be so in Gmail.
    // History only reports changes after the cursor, so mail read, archived or
    // deleted elsewhere while sync was down (or before the cursor existed) would
    // stay unread here for ever. Two id lists from Gmail catch every such row.
    let reconciled = 0
    if (Date.now() < deadline - 5_000) {
      const [gmailInbox, gmailUnread] = await Promise.all([
        listIds(gmail, 'in:inbox', 10_000).then((ids) => new Set(ids)),
        listIds(gmail, 'is:unread', 10_000).then((ids) => new Set(ids)),
      ])
      const claimed: Array<{ gmail_message_id: string; is_unread: boolean; is_starred: boolean; labels: string[] | null }> = []
      for (let from = 0; ; from += 1000) {
        const { data, error } = await scopeToMailbox(
          supabase
            .from('email_logs')
            .select('gmail_message_id, is_unread, is_starred, labels')
            .not('gmail_message_id', 'is', null)
            .or('is_unread.eq.true,labels.cs.{INBOX}')
        ).range(from, from + 999)
        if (error) throw new Error(error.message)
        claimed.push(...((data ?? []) as typeof claimed))
        if (!data || data.length < 1000) break
      }
      const stale = claimed.filter((r) => {
        const labels = r.labels ?? []
        if (labels.includes('TRASH')) return false
        return (r.is_unread && !gmailUnread.has(r.gmail_message_id)) || (labels.includes('INBOX') && !gmailInbox.has(r.gmail_message_id))
      })
      for (const r of stale) {
        stored.set(r.gmail_message_id, { is_unread: r.is_unread, is_starred: r.is_starred, labels: r.labels ?? [] })
      }
      const before = updated
      await mapPool(stale.map((r) => r.gmail_message_id), deadline, refreshOne)
      reconciled = updated - before
    }

    // ---- 5. Side effects ------------------------------------------------------
    if (inboundReplies.length > 0) {
      try { await applyInboundApprovalReplies(inboundReplies, supabase) } catch { /* non-fatal */ }
    }
    // Cron only: a backfill would otherwise fire hundreds of alerts.
    // New-mail alerts go to Rob's devices, so only for his mailbox.
    if (notify && isOwnerMailbox && newInbound.length > 0) {
      try { await dispatchNewMailPush(newInbound) } catch { /* non-fatal */ }
    }

    // ---- 6. Move the cursor once everything due this run was attempted ----------
    // A run that hit its time budget keeps the old cursor (or window), so the next
    // run carries on from the same point. A message that failed to store is logged
    // and shown in the inbox; Backfill re-reads it.
    if (remaining === 0) {
      await saveState(supabase, token.id, {
        gmail_history_id: nextHistoryId,
        gmail_synced_at: new Date(startedAt).toISOString(),
        gmail_sync_error: failed > 0 ? `${failed} message${failed === 1 ? '' : 's'} could not be stored` : null,
        gmail_sync_error_at: failed > 0 ? new Date().toISOString() : null,
      })
    } else {
      console.warn(`[gmail-sync] partial run (${mode}): ${remaining} messages still to fetch`)
    }

    console.log(
      `[gmail-sync] ${mode}: scanned ${toCheck.length}, inserted ${inserted}, updated ${updated} (${reconciled} reconciled), remaining ${remaining}, failed ${failed}, ${Date.now() - startedAt}ms`
    )
    return { mode, scanned: toCheck.length, inserted, updated, skipped: toCheck.length - toFetch.length, remaining }
  } catch (err) {
    if (isInvalidGrant(err)) {
      await markTokenNeedsReconnect(token.id)
      await saveState(supabase, token.id, {
        gmail_sync_error: 'Google disconnected: reconnect your Google account',
        gmail_sync_error_at: new Date().toISOString(),
      })
      console.error('[gmail-sync] invalid_grant: Google account needs reconnecting')
      return { ...empty('window'), reconnectRequired: true }
    }
    console.error('[gmail-sync] failed:', errorMessage(err))
    await saveState(supabase, token.id, {
      gmail_sync_error: errorMessage(err).slice(0, 500),
      gmail_sync_error_at: new Date().toISOString(),
    })
    throw err
  }
}

/**
 * Cron: sync every connected mailbox, the owner's first. The time budget is
 * shared, so with three mailboxes each gets a slice; whatever a run doesn't
 * reach is picked up next time (each mailbox keeps its own cursor). One
 * mailbox failing never stops the others.
 */
export async function syncAllMailboxes({ budgetMs = 45_000, sinceDays = 14 }: { budgetMs?: number; sinceDays?: number } = {}) {
  const supabase = createClient()
  const { data, error } = await supabase.from('google_tokens').select('id, email, needs_reconnect').order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  const owner = await getOwnerToken()
  const rows = ((data ?? []) as Array<{ id: string; email: string | null; needs_reconnect: boolean | null }>).filter((t) => !t.needs_reconnect)
  rows.sort((a, b) => (a.id === owner?.id ? -1 : b.id === owner?.id ? 1 : 0))
  const deadline = Date.now() + budgetMs
  const results: Array<{ email: string | null; result?: SyncResult; error?: string }> = []
  for (let i = 0; i < rows.length; i++) {
    const left = deadline - Date.now()
    if (left < 3_000) {
      results.push({ email: rows[i].email, error: 'Skipped: out of time this run' })
      continue
    }
    const slice = Math.floor(left / (rows.length - i))
    try {
      results.push({ email: rows[i].email, result: await syncMailbox({ tokenId: rows[i].id, sinceDays, notify: true, budgetMs: slice }) })
    } catch (err) {
      results.push({ email: rows[i].email, error: errorMessage(err) })
    }
  }
  return { mailboxes: results }
}
