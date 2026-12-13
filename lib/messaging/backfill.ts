import type { SupabaseClient } from '@supabase/supabase-js'
import { ingestChat } from './ingest'
import type { InboundMessage, MessagingAccount } from './types'
import { listChatMessages, listChats } from './waha/client'
import { wahaToInbound } from './waha/inbound'
import { serial } from './waha/normalise'

// Webhooks only carry messages from the moment WhatsApp is linked. This pulls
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
const skip = (id: string) => id.endsWith('@broadcast') || id.endsWith('@newsletter')

export async function backfillAccount(
  supabase: SupabaseClient,
  account: MessagingAccount,
  opts: { days?: number; maxChats?: number; chatIds?: string[] } = {}
): Promise<BackfillResult> {
  if (!account.external_account_id) throw new Error('WhatsApp is not connected yet')
  const sinceMs = Date.now() - (opts.days ?? 30) * DAY
  const since = new Date(sinceMs).toISOString()
  const maxChats = opts.maxChats ?? 40

  let chats: Array<{ id: string; name: string | null }> = []
  let more = false
  if (opts.chatIds?.length) {
    chats = opts.chatIds.map((id) => ({ id, name: null }))
  } else {
    for (let offset = 0; offset < 500 && !more; offset += 50) {
      const page = await listChats(50, offset)
      let reachedOld = false
      for (const c of page) {
        const id = serial(c.id)
        if (!id || skip(id)) continue
        const ts = c.conversationTimestamp ?? c.timestamp ?? null
        if (ts && ts * 1000 < sinceMs) {
          reachedOld = true
          continue
        }
        if (chats.length >= maxChats) {
          more = true
          break
        }
        chats.push({ id, name: c.name ?? null })
      }
      if (reachedOld || page.length < 50) break
    }
  }

  const lidCache = new Map<string, string>()
  const result: BackfillResult = { chats: chats.length, matchedChats: 0, inserted: 0, more }
  for (const chat of chats) {
    try {
      const raw = await listChatMessages(chat.id, 100)
      const inbound: InboundMessage[] = []
      for (const m of raw) {
        const msg = await wahaToInbound('message.any', m, {
          session: account.external_account_id,
          selfId: account.self_provider_id,
          lidCache,
          chatName: chat.name,
          chatId: chat.id,
        })
        if (msg && msg.occurredAt >= since) inbound.push(msg)
      }
      if (inbound.length === 0) continue
      const r = await ingestChat(supabase, account, inbound)
      if (r.stored) {
        result.matchedChats++
        result.inserted += r.inserted
      }
    } catch (err) {
      console.error(`WhatsApp backfill: chat ${chat.id} failed:`, err instanceof Error ? err.message : err)
    }
  }
  await supabase.from('messaging_accounts').update({ last_backfill_at: new Date().toISOString() }).eq('id', account.id)
  return result
}
