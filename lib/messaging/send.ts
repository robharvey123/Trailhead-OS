import type { SupabaseClient } from '@supabase/supabase-js'
import { ingestChat } from './ingest'
import { dialDigits } from './phone'
import { bridgeChatKey, bridgeMessageKey, storeWhatsAppMessages } from './sinks/whatsapp'
import type { InboundMessage, MessagingAccount, Party } from './types'
import { checkNumber, sendText } from './waha/client'
import { messageKey, serial } from './waha/normalise'
import type { WhatsAppMessage } from '@/lib/types'

// Sending from the OS over the live WhatsApp bridge. Deliberately one chat per
// call: a reply in an existing 1:1 or group chat, or a first message to one
// contact. There is no list or broadcast send, by design.

export const MAX_SEND_CHARS = 4096

export type SendTarget = { conversationId: string } | { contactId: string }

export class SendError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export interface SendResult {
  conversationId: string | null
  /** The stored row, or null when WAHA gave no id (the webhook echo stores it moments later). */
  message: WhatsAppMessage | null
}

/** The message key id from WAHA's send response; engines shape it differently. */
export function sentMessageId(resp: Record<string, unknown>): string | null {
  const d = (resp._data ?? {}) as Record<string, unknown>
  const key = (resp.key ?? d.key ?? {}) as Record<string, unknown>
  const info = (d.Info ?? {}) as Record<string, unknown>
  const raw = serial(resp.id) ?? serial(key.id) ?? serial(d.id) ?? serial(info.ID) ?? serial(resp.ID)
  return raw ? messageKey(raw) : null
}

export function cleanSendText(text: unknown): string {
  if (typeof text !== 'string') throw new SendError('Type a message first', 400)
  const t = text.replace(/\r\n/g, '\n').trim()
  if (!t) throw new SendError('Type a message first', 400)
  if (t.length > MAX_SEND_CHARS) throw new SendError(`Messages are limited to ${MAX_SEND_CHARS} characters`, 400)
  return t
}

async function connectedAccount(service: SupabaseClient): Promise<MessagingAccount> {
  const { data } = await service
    .from('messaging_accounts')
    .select('*')
    .eq('provider', 'waha')
    .eq('channel', 'whatsapp')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const account = data as MessagingAccount | null
  if (!account?.external_account_id) throw new SendError('Connect WhatsApp in Settings > Integrations first', 400)
  if (account.status !== 'connected') throw new SendError('WhatsApp is not connected. Reconnect it in Settings > Integrations', 409)
  return account
}

/** Where a send goes: the chat id plus how to store the copy. */
async function resolveTarget(
  service: SupabaseClient,
  target: SendTarget
): Promise<{ chatId: string; isGroup: boolean; chatName: string | null; conversationId: string | null; counterpart: Party | null }> {
  if ('conversationId' in target) {
    const { data } = await service
      .from('whatsapp_conversations')
      .select('id, wa_chat_id, title, is_group, owner_only')
      .eq('id', target.conversationId)
      .maybeSingle()
    const conv = data as { id: string; wa_chat_id: string | null; title: string; is_group: boolean; owner_only: boolean | null } | null
    if (!conv) throw new SendError('Conversation not found', 404)
    if (!conv.wa_chat_id?.startsWith('waha:')) throw new SendError('This chat was imported, not synced live, so it cannot be replied to from here', 400)
    return { chatId: conv.wa_chat_id.slice('waha:'.length), isGroup: conv.is_group, chatName: conv.title, conversationId: conv.id, counterpart: null }
  }

  const { data } = await service.from('contacts').select('id, name, phone').eq('id', target.contactId).maybeSingle()
  const contact = data as { id: string; name: string; phone: string | null } | null
  if (!contact) throw new SendError('Contact not found', 404)
  const digits = dialDigits(contact.phone)
  if (!digits) throw new SendError('Add a mobile number to this contact first', 400)
  const check = await checkNumber(digits)
  if (!check.exists) throw new SendError(`${contact.phone} is not on WhatsApp`, 400)
  const pnDigits = check.pn ? check.pn.split('@')[0].replace(/\D/g, '') : digits
  const chatId = `${pnDigits}@c.us`
  const existing = await service.from('whatsapp_conversations').select('id').eq('wa_chat_id', bridgeChatKey(chatId)).maybeSingle()
  return {
    chatId,
    isGroup: false,
    chatName: null,
    conversationId: (existing.data as { id: string } | null)?.id ?? null,
    counterpart: { providerId: chatId, name: contact.name, phone: `+${pnDigits}`, profileUrl: null, isSelf: false },
  }
}

export async function sendWhatsApp(service: SupabaseClient, target: SendTarget, rawText: unknown): Promise<SendResult> {
  const text = cleanSendText(rawText)
  const account = await connectedAccount(service)
  const to = await resolveTarget(service, target)

  const resp = await sendText(to.chatId, text)
  const id = sentMessageId(resp)
  if (!id) return { conversationId: to.conversationId, message: null }

  const self: Party = { providerId: account.self_provider_id ?? 'me', name: null, phone: null, profileUrl: null, isSelf: true }
  const msg: InboundMessage = {
    channel: 'whatsapp',
    externalAccountId: account.external_account_id!,
    kind: 'new',
    chatId: to.chatId,
    chatName: to.chatName,
    isGroup: to.isGroup,
    messageId: id,
    text,
    attachments: [],
    occurredAt: new Date().toISOString(),
    fromSelf: true,
    sender: self,
    attendees: to.counterpart ? [self, to.counterpart] : [self],
  }

  let conversationId = to.conversationId
  if (conversationId) {
    // Existing chat: store straight into it. The webhook echo dedupes on the id.
    const r = await storeWhatsAppMessages(service, account, [msg], [])
    conversationId = r.conversationId
  } else {
    // First message to a contact: the normal matching path creates the chat.
    const r = await ingestChat(service, account, [msg])
    conversationId = r.stored ? r.conversationId : null
  }

  // Sent from a contact's page: make sure the chat is filed under that contact,
  // so the message shows in their feed and counts as their last touch even when
  // phone matching missed (a number saved in another format, a new chat).
  if ('contactId' in target && conversationId) {
    await linkChatToContact(service, conversationId, target.contactId, to.chatId, to.counterpart?.name ?? null).catch(() => {})
  }

  const { data } = await service.from('whatsapp_messages').select('*').eq('wa_message_id', bridgeMessageKey(id)).maybeSingle()
  return { conversationId, message: (data as WhatsAppMessage | null) ?? null }
}

async function linkChatToContact(
  service: SupabaseClient,
  conversationId: string,
  contactId: string,
  chatId: string,
  name: string | null,
): Promise<void> {
  const { data: parts } = await service
    .from('whatsapp_participants')
    .select('id, contact_id, wa_id, is_self')
    .eq('conversation_id', conversationId)
  const rows = (parts ?? []) as Array<{ id: string; contact_id: string | null; wa_id: string | null; is_self: boolean }>
  if (rows.some((p) => p.contact_id === contactId)) return

  // The counterpart row for this chat id, else the one unmatched non-self row of a 1:1.
  const others = rows.filter((p) => !p.is_self && !p.contact_id)
  const target = rows.find((p) => p.wa_id === chatId && !p.contact_id) ?? (others.length === 1 ? others[0] : null)
  if (target) {
    await service.from('whatsapp_participants').update({ contact_id: contactId }).eq('id', target.id)
    return
  }
  const display = (name ?? chatId).trim()
  await service.from('whatsapp_participants').insert({
    conversation_id: conversationId,
    contact_id: contactId,
    wa_id: chatId,
    display_name: display,
    normalised_name: display.toLowerCase().replace(/\s+/g, ' '),
    is_self: false,
  })
}
