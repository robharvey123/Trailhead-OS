import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanDisplayName, normaliseParticipantName } from '@/lib/whatsapp/normalise'
import { formatPhone } from '../phone'
import type { InboundMessage, MessagingAccount, MessagingChannel, Party, ResolvedParty } from '../types'

// Live bridge messages into the existing whatsapp_* chat tables, so the
// contact and account Activity feeds show them with no extra reader. WhatsApp
// (WAHA) and LinkedIn (Chrome extension) both land here, told apart by the
// conversation's channel and the key prefix. Every row the bridge writes is
// owner_only (RLS: owner role only) and source 'live_bridge'.

export interface WhatsAppSinkResult {
  conversationId: string
  inserted: number
  updated: number
}

const SELF_NAME = 'You'

const PREFIX: Record<MessagingChannel, string> = { whatsapp: 'waha', linkedin: 'li', instagram: 'ig' }
export const bridgeChatKey = (chatId: string, channel: MessagingChannel = 'whatsapp') => `${PREFIX[channel]}:${chatId}`
export const bridgeMessageKey = (messageId: string, channel: MessagingChannel = 'whatsapp') => `${PREFIX[channel]}:${messageId}`

function partyName(p: Party, contactName?: string | null): string {
  return cleanDisplayName(contactName || p.name || formatPhone(p.phone) || p.providerId.split('@')[0]) || 'Unknown'
}

async function findOrCreateConversation(
  supabase: SupabaseClient,
  msg: InboundMessage,
  resolved: ResolvedParty[]
): Promise<{ id: string; account_id: string | null }> {
  const key = bridgeChatKey(msg.chatId, msg.channel)
  const existing = await supabase.from('whatsapp_conversations').select('id, account_id').eq('wa_chat_id', key).maybeSingle()
  if (existing.data) return existing.data as { id: string; account_id: string | null }

  const counterpart = !msg.isGroup ? resolved.find((r) => r.contactId) ?? resolved[0] : null
  const title = msg.chatName || (counterpart ? partyName(counterpart, counterpart.contactName) : msg.channel === 'linkedin' ? 'LinkedIn group' : 'WhatsApp group')
  const { data, error } = await supabase
    .from('whatsapp_conversations')
    .insert({
      wa_chat_id: key,
      channel: msg.channel === 'linkedin' ? 'linkedin' : 'whatsapp',
      title,
      is_group: msg.isGroup,
      account_id: counterpart?.accountId ?? null,
      is_personal: false,
      client_visible: false,
      owner_only: true,
    })
    .select('id, account_id')
    .single()
  if (error?.code === '23505') {
    const again = await supabase.from('whatsapp_conversations').select('id, account_id').eq('wa_chat_id', key).single()
    if (again.data) return again.data as { id: string; account_id: string | null }
  }
  if (error || !data) throw new Error(`WhatsApp conversation save failed: ${error?.message ?? 'no row'}`)
  return data as { id: string; account_id: string | null }
}

type ParticipantRow = { id: string; wa_id: string | null; normalised_name: string; contact_id: string | null; is_self: boolean }

class Participants {
  private rows: ParticipantRow[] = []
  constructor(private supabase: SupabaseClient, private conversationId: string) {}

  async load() {
    const { data } = await this.supabase
      .from('whatsapp_participants')
      .select('id, wa_id, normalised_name, contact_id, is_self')
      .eq('conversation_id', this.conversationId)
    this.rows = (data ?? []) as ParticipantRow[]
  }

  /** The participant for a party, created on first sight. Never overwrites a contact set by hand. */
  async ensure(p: Party, contact: { id: string | null; name: string | null } | null): Promise<ParticipantRow> {
    const self = p.isSelf
    const found = self ? this.rows.find((r) => r.is_self) : this.rows.find((r) => r.wa_id === p.providerId)
    if (found) {
      if (!found.contact_id && contact?.id) {
        await this.supabase.from('whatsapp_participants').update({ contact_id: contact.id }).eq('id', found.id)
        found.contact_id = contact.id
      }
      if (!found.wa_id && p.providerId) {
        await this.supabase.from('whatsapp_participants').update({ wa_id: p.providerId }).eq('id', found.id)
        found.wa_id = p.providerId
      }
      return found
    }
    const display = self ? SELF_NAME : partyName(p, contact?.name)
    let normalised = normaliseParticipantName(display)
    if (this.rows.some((r) => r.normalised_name === normalised)) normalised = `${normalised} (${p.providerId.split('@')[0].slice(-4)})`
    const { data, error } = await this.supabase
      .from('whatsapp_participants')
      .insert({
        conversation_id: this.conversationId,
        display_name: display,
        normalised_name: normalised,
        contact_id: self ? null : contact?.id ?? null,
        is_self: self,
        wa_id: p.providerId || null,
      })
      .select('id, wa_id, normalised_name, contact_id, is_self')
      .single()
    if (error?.code === '23505') {
      await this.load()
      const again = this.rows.find((r) => (self ? r.is_self : r.wa_id === p.providerId) || r.normalised_name === normalised)
      if (again) return again
    }
    if (error || !data) throw new Error(`WhatsApp participant save failed: ${error?.message ?? 'no row'}`)
    this.rows.push(data as ParticipantRow)
    return data as ParticipantRow
  }
}

export async function storeWhatsAppMessages(
  supabase: SupabaseClient,
  account: MessagingAccount,
  msgs: InboundMessage[],
  resolved: ResolvedParty[]
): Promise<WhatsAppSinkResult> {
  const ordered = [...msgs].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
  const conv = await findOrCreateConversation(supabase, ordered[ordered.length - 1], resolved)
  const participants = new Participants(supabase, conv.id)
  await participants.load()
  const byProvider = new Map(resolved.map((r) => [r.providerId, r]))

  // Everyone in the chat gets a participant row, so a group shows all its members.
  for (const r of resolved) await participants.ensure(r, { id: r.contactId, name: r.contactName })

  let inserted = 0
  let updated = 0
  let lastAt: string | null = null
  for (const m of ordered) {
    const key = bridgeMessageKey(m.messageId, m.channel)
    if (m.kind === 'edited') {
      const { count } = await supabase
        .from('whatsapp_messages')
        .update({ body: m.text, edited_at: new Date().toISOString() }, { count: 'exact' })
        .eq('wa_message_id', key)
      updated += count ?? 0
      continue
    }
    if (m.kind === 'deleted') {
      const { count } = await supabase
        .from('whatsapp_messages')
        .update({ revoked_at: new Date().toISOString() }, { count: 'exact' })
        .eq('wa_message_id', key)
      updated += count ?? 0
      continue
    }

    const senderResolved = m.fromSelf ? null : byProvider.get(m.sender.providerId) ?? null
    const sender = await participants.ensure(
      { ...m.sender, isSelf: m.fromSelf, providerId: m.fromSelf ? account.self_provider_id || m.sender.providerId : m.sender.providerId },
      senderResolved ? { id: senderResolved.contactId, name: senderResolved.contactName } : null
    )
    const media = m.attachments[0]
    const row = {
      wa_message_id: key,
      conversation_id: conv.id,
      sender_participant_id: sender.id,
      direction: m.fromSelf ? 'outbound' : 'inbound',
      wa_id: m.fromSelf ? null : m.sender.providerId || null,
      display_name: m.fromSelf ? SELF_NAME : partyName(m.sender, senderResolved?.contactName),
      contact_id: m.fromSelf ? null : sender.contact_id,
      account_id: conv.account_id,
      type: m.text ? 'text' : media ? 'media' : 'text',
      body: m.text ?? (media ? `[${media.type}]` : null),
      media_filename: media ? media.name ?? media.type : null,
      source: 'live_bridge',
      is_personal: false,
      client_visible: false,
      owner_only: true,
      is_draft: false,
      occurred_at: m.occurredAt,
      occurred_at_precision: 'exact',
    }
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .upsert(row, { onConflict: 'wa_message_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw new Error(`WhatsApp message save failed: ${error.message}`)
    inserted += data?.length ?? 0
    if (!lastAt || m.occurredAt > lastAt) lastAt = m.occurredAt
  }

  if (lastAt) {
    const { data: cur } = await supabase.from('whatsapp_conversations').select('last_message_at').eq('id', conv.id).single()
    if (!cur?.last_message_at || cur.last_message_at < lastAt) {
      await supabase.from('whatsapp_conversations').update({ last_message_at: lastAt }).eq('id', conv.id)
    }
  }
  return { conversationId: conv.id, inserted, updated }
}
