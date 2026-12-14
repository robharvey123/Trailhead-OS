import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { chatIsMatched, ingestChat, resolveParties } from '../ingest'
import { notifyWhatsAppMessage, shouldNotify } from '../notify'
import { bridgeChatKey } from '../sinks/whatsapp'
import type { InboundMessage, MessagingAccount } from '../types'
import { fromLinkedIn, isInboxConversation, parseMe, toParty, type LiConversation, type LiMe, type LiMessage } from './normalise'

// Server half of the LinkedIn bridge. The Chrome extension in Rob's own Chrome
// does the LinkedIn calls (his session, IP and browser) and posts raw results
// here; this decides what to store and tells the extension what to fetch next.
//
// Protocol (POST /api/webhooks/linkedin, Authorization: Bearer <bridge token>):
//   hello     { me }                                   -> { config, fetch }
//   sync      { me, conversations, full }              -> { config, fetch }
//   messages  { me, conversation, messages, handles }  -> { stored, inserted }
//   status    { state: 'logged_out' | 'error', detail }
// `fetch` lists chats whose messages the OS wants: chats with a CRM contact in
// them that changed since we last stored them, plus history Rob asked for by
// linking someone. Chats with nobody from the CRM are never fetched; their
// people only show under Unmatched in Settings, with no message text kept.

/** LinkedIn web API query ids. They change now and then; mautrix-linkedin tracks them (pkg/linkedingo/constants.go). */
export const LINKEDIN_QUERY_IDS = {
  conversations: 'messengerConversations.0d5e6781bbee71c3e51c8843c6519f48',
  conversationsWithSyncToken: 'messengerConversations.74c17e85611b60b7ba2700481151a316',
  conversationsWithCursor: 'messengerConversations.9501074288a12f3ae9e3c7ea243bccbf',
  messagesByAnchorTimestamp: 'messengerMessages.d8ea76885a52fd5dc5c317078ab7c977',
} as const

export interface BridgeConfig {
  queryIds: typeof LINKEDIN_QUERY_IDS
  /** Minutes between inbox checks (the extension adds jitter). */
  pollMinutes: number
  /** Look up vanity names (linkedin.com/in/<name>) for new people, so contacts' LinkedIn URLs match. */
  resolveHandles: boolean
  /** Drop the sync token once and list the inbox again (Sync button in Settings). */
  resetSyncToken: boolean
  /** Hard cap on LinkedIn calls per run, to stay well inside normal browsing. */
  maxFetchesPerRun: number
  /** Inbox pages (20 chats each) read on a full sync. */
  fullSyncPages: number
  /** Reading Rob's 1st-degree connections (My Network list) to match contacts. */
  connections: ConnectionsConfig
}

export interface ConnectionsConfig {
  enabled: boolean
  /** GET {path}?decorationId=…&q=search&sortType=RECENTLY_ADDED&start=N&count=N, as the My Network page does. */
  path: string
  decorationId: string
  pageSize: number
  /** Pages per run while reading the whole list (a run is every few minutes). */
  pagesPerRun: number
  /** Once the whole list is read, look at the newest page this often. */
  refreshHours: number
  /** Read the whole list again from the top (Settings button). */
  restart: boolean
}

export const CONNECTIONS_DEFAULTS: Omit<ConnectionsConfig, 'enabled' | 'restart'> = {
  path: '/voyager/api/relationships/dash/connections',
  decorationId: 'com.linkedin.voyager.dash.deco.web.mynetwork.ConnectionListWithProfile-16',
  pageSize: 40,
  pagesPerRun: 4,
  refreshHours: 24,
}

export interface FetchRequest {
  conversationUrn: string
  /** Only messages delivered after this (epoch ms); null for history. */
  since: number | null
  count: number
}

const HISTORY_COUNT = 40
const CHANGED_COUNT = 20

export function hashBridgeToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function newBridgeToken(): string {
  return `lib_${randomBytes(24).toString('base64url')}`
}

export function bridgeConfig(account: MessagingAccount): BridgeConfig {
  const state = (account.sync_state ?? {}) as { resync_requested_at?: string | null; connections_requested_at?: string | null }
  return {
    queryIds: LINKEDIN_QUERY_IDS,
    pollMinutes: 4,
    resolveHandles: process.env.LINKEDIN_RESOLVE_HANDLES !== 'off',
    resetSyncToken: !!state.resync_requested_at,
    maxFetchesPerRun: 12,
    fullSyncPages: 3,
    connections: {
      ...CONNECTIONS_DEFAULTS,
      enabled: process.env.LINKEDIN_CONNECTIONS !== 'off',
      restart: !!state.connections_requested_at,
    },
  }
}

export async function accountForToken(service: SupabaseClient, token: string | null): Promise<MessagingAccount | null> {
  if (!token || token.length < 20) return null
  const { data } = await service
    .from('messaging_accounts')
    .select('*')
    .eq('bridge_token_hash', hashBridgeToken(token))
    .eq('provider', 'extension')
    .maybeSingle()
  return (data as MessagingAccount | null) ?? null
}

/** Record who the extension is signed in as, and that it is alive. */
export async function markAlive(service: SupabaseClient, account: MessagingAccount, me: LiMe, extra: Record<string, unknown> = {}): Promise<MessagingAccount> {
  const state = { ...((account.sync_state ?? {}) as Record<string, unknown>), last_seen_at: new Date().toISOString(), ...extra }
  const patch = {
    external_account_id: `linkedin:${me.memberId}`,
    label: me.name ? `LinkedIn · ${me.name}` : 'LinkedIn',
    handle: me.handle,
    self_provider_id: me.memberId,
    status: 'connected' as const,
    status_detail: null,
    sync_state: state,
  }
  const { data, error } = await service.from('messaging_accounts').update(patch).eq('id', account.id).select('*').single()
  if (error?.code === '23505') {
    throw new Error('This LinkedIn account is already connected under another bridge token. Disconnect the old one in Settings first.')
  }
  if (error || !data) throw new Error(`Could not update the LinkedIn connection: ${error?.message ?? 'no row'}`)
  return data as MessagingAccount
}

export function readMe(raw: unknown): LiMe {
  const me = parseMe(raw)
  if (!me) throw new BridgeError('Could not tell which LinkedIn account this is (no member id in /me).', 400)
  return me
}

export class BridgeError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/** Chats Rob asked for by linking someone (Settings or contact Sync now). */
async function historyRequests(service: SupabaseClient, account: MessagingAccount): Promise<FetchRequest[]> {
  const { data } = await service
    .from('messaging_identities')
    .select('last_chat_id')
    .eq('channel', 'linkedin')
    .not('history_requested_at', 'is', null)
    .not('contact_id', 'is', null)
    .not('last_chat_id', 'is', null)
    .or(`account_id.eq.${account.id},account_id.is.null`)
    .limit(10)
  const ids = [...new Set(((data ?? []) as Array<{ last_chat_id: string }>).map((r) => r.last_chat_id))]
  return ids.map((conversationUrn) => ({ conversationUrn, since: null, count: HISTORY_COUNT }))
}

export interface SyncResult {
  conversations: number
  matched: number
  fetch: FetchRequest[]
}

/**
 * A page of changed conversations. Unmatched chats: their people are recorded
 * (no text). Matched chats: ask for their messages since the last one stored.
 */
export async function handleSync(
  service: SupabaseClient,
  account: MessagingAccount,
  me: LiMe,
  conversations: LiConversation[],
  handles: Record<string, string | null> = {}
): Promise<SyncResult> {
  const inbox = conversations.filter((c) => c.entityUrn && isInboxConversation(c))
  const keys = inbox.map((c) => bridgeChatKey(c.entityUrn as string, 'linkedin'))
  const stored = new Map<string, number>()
  if (keys.length) {
    const { data } = await service.from('whatsapp_conversations').select('wa_chat_id, last_message_at').in('wa_chat_id', keys)
    for (const r of (data ?? []) as Array<{ wa_chat_id: string; last_message_at: string | null }>) {
      stored.set(r.wa_chat_id, r.last_message_at ? new Date(r.last_message_at).getTime() : 0)
    }
  }

  const fetch: FetchRequest[] = []
  let matched = 0
  for (const conv of inbox) {
    const urn = conv.entityUrn as string
    const key = bridgeChatKey(urn, 'linkedin')
    const parties = (conv.conversationParticipants ?? []).map((p) => toParty(p, me, handles)).filter((p): p is NonNullable<typeof p> => !!p && !p.isSelf)
    if (parties.length === 0) continue
    const resolved = await resolveParties(service, 'linkedin', parties)
    if (chatIsMatched(resolved)) {
      matched++
      const last = stored.get(key)
      const activity = conv.lastActivityAt ?? Date.now()
      if (last === undefined) fetch.push({ conversationUrn: urn, since: null, count: CHANGED_COUNT })
      else if (activity > last) fetch.push({ conversationUrn: urn, since: last, count: CHANGED_COUNT })
      continue
    }
    // Nobody from the CRM: run the chat's latest message through ingest, which
    // records who they are (for Unmatched in Settings) and stores no text.
    const latest = fromLinkedIn(conv, conv.messages?.elements ?? [], me, handles).filter((m) => m.kind === 'new')
    if (latest.length) await ingestChat(service, account, latest)
    else {
      // No usable message (a shared post, say): still note the people.
      const msgs: InboundMessage[] = [
        {
          channel: 'linkedin',
          externalAccountId: me.memberId,
          kind: 'edited', // not counted as a message
          chatId: urn,
          chatName: conv.title ?? null,
          isGroup: !!conv.groupChat,
          messageId: `${urn}#seen`,
          text: null,
          attachments: [],
          occurredAt: new Date(conv.lastActivityAt ?? Date.now()).toISOString(),
          fromSelf: false,
          sender: parties[0],
          attendees: parties,
        },
      ]
      await ingestChat(service, account, msgs)
    }
  }

  for (const h of await historyRequests(service, account)) {
    if (!fetch.some((f) => f.conversationUrn === h.conversationUrn)) fetch.push(h)
  }
  return { conversations: inbox.length, matched, fetch }
}

export interface MessagesResult {
  stored: boolean
  inserted: number
}

/** Messages for one chat the OS asked for. */
export async function handleMessages(
  service: SupabaseClient,
  account: MessagingAccount,
  me: LiMe,
  conversation: LiConversation,
  messages: LiMessage[],
  handles: Record<string, string | null> = {}
): Promise<MessagesResult> {
  const urn = conversation.entityUrn
  if (!urn) throw new BridgeError('conversation.entityUrn is missing', 400)
  const msgs = fromLinkedIn(conversation, messages, me, handles)

  // History asked for by linking someone is now served, whatever came back.
  await service
    .from('messaging_identities')
    .update({ history_requested_at: null })
    .eq('channel', 'linkedin')
    .eq('last_chat_id', urn)
    .not('history_requested_at', 'is', null)

  if (msgs.length === 0) return { stored: false, inserted: 0 }
  const result = await ingestChat(service, account, msgs)
  if (!result.stored) return { stored: false, inserted: 0 }

  // One push per batch: the newest message from them, if it is fresh.
  const newest = [...msgs].reverse().find((m) => m.kind === 'new' && !m.fromSelf)
  if (newest && shouldNotify(newest, result.inserted)) await notifyWhatsAppMessage(service, newest, result.conversationId)
  return { stored: true, inserted: result.inserted }
}
