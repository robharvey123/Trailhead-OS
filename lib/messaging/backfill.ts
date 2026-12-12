import type { SupabaseClient } from '@supabase/supabase-js'
import { ingestChat } from './ingest'
import { getChat, listChatAttendees, listChatMessages, listChats, type UnipileChat } from './unipile/client'
import { fromApiMessage, partiesFromAttendees } from './unipile/normalise'
import type { InboundMessage, MessagingAccount } from './types'

// Webhooks only carry messages from the moment an account connects. This pulls
// recent history: on connect, from the Sync button, and for one chat when Rob
// links an unmatched person to a contact. Unmatched chats are counted, never
// stored, exactly as in the webhook path.

export interface BackfillResult {
  chats: number
  matchedChats: number
  inserted: number
  /** More chats in the window than this run covered; press Sync again. */
  more: boolean
}

const DAY = 24 * 60 * 60 * 1000

async function pullChat(supabase: SupabaseClient, account: MessagingAccount, chat: UnipileChat, since: string) {
  const [{ items: attendees = [] }, { items: messages = [] }] = await Promise.all([
    listChatAttendees(chat.id),
    listChatMessages(chat.id, { limit: 100 }),
  ])
  const parties = partiesFromAttendees(account.channel, attendees, account.self_provider_id)
  const inbound = messages
    .map((m) => fromApiMessage({ channel: account.channel, externalAccountId: account.external_account_id!, chat, parties, attendees, message: m }))
    .filter((m): m is InboundMessage => !!m && m.occurredAt >= since)
  if (inbound.length === 0) return null
  return ingestChat(supabase, account, inbound)
}

export async function backfillAccount(
  supabase: SupabaseClient,
  account: MessagingAccount,
  opts: { days?: number; maxChats?: number; chatIds?: string[] } = {}
): Promise<BackfillResult> {
  if (!account.external_account_id) throw new Error('Account is not connected yet')
  const since = new Date(Date.now() - (opts.days ?? 30) * DAY).toISOString()
  const maxChats = opts.maxChats ?? 40

  let chats: UnipileChat[] = []
  let more = false
  if (opts.chatIds?.length) {
    chats = await Promise.all(opts.chatIds.map((id) => getChat(id)))
  } else {
    let cursor: string | null | undefined = null
    do {
      const page: { items?: UnipileChat[]; cursor?: string | null } = await listChats(account.external_account_id, { limit: 50, cursor })
      const items = page.items ?? []
      for (const c of items) {
        if (c.timestamp && c.timestamp < since) continue
        if (chats.length >= maxChats) {
          more = true
          break
        }
        chats.push(c)
      }
      cursor = page.cursor
      const oldest = items[items.length - 1]?.timestamp
      if (more || !items.length || (oldest && oldest < since)) break
    } while (cursor)
  }

  const result: BackfillResult = { chats: chats.length, matchedChats: 0, inserted: 0, more }
  for (const chat of chats) {
    try {
      const r = await pullChat(supabase, account, chat, since)
      if (r?.stored) {
        result.matchedChats++
        result.inserted += r.inserted
      }
    } catch (err) {
      console.error(`Messaging backfill: chat ${chat.id} failed:`, err instanceof Error ? err.message : err)
    }
  }
  await supabase.from('messaging_accounts').update({ last_backfill_at: new Date().toISOString() }).eq('id', account.id)
  return result
}
