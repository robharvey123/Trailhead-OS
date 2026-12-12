// Unipile payloads → InboundMessage. Pure, so the webhook and the history pull
// share one shape and both are unit tested (normalise.test.ts). Unipile mixes
// 0/1 and booleans across endpoints; everything goes through truthy().

import { phoneKey, whatsappPhone } from '../phone'
import type { InboundAttachment, InboundMessage, MessagingChannel, Party } from '../types'
import type { UnipileAttendee, UnipileChat, UnipileMessage } from './client'
import { channelFromProvider } from './client'

type Json = Record<string, unknown>

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const truthy = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 'true'

function sameId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const ka = phoneKey(a)
  return !!ka && ka === phoneKey(b)
}

function party(channel: MessagingChannel, providerId: string, name: string | null, profileUrl: string | null, isSelf: boolean): Party {
  return {
    providerId,
    name,
    phone: channel === 'whatsapp' ? whatsappPhone(providerId) : null,
    profileUrl,
    isSelf,
  }
}

function attachmentsOf(raw: unknown): InboundAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw.map((a) => {
    const o = (a ?? {}) as Json
    return { type: str(o.type) ?? str(o.mimetype) ?? 'file', name: str(o.file_name) ?? str(o.filename) ?? null }
  })
}

const KIND_BY_EVENT: Record<string, InboundMessage['kind']> = {
  message_received: 'new',
  message_edited: 'edited',
  message_deleted: 'deleted',
}

/** A 'messaging' webhook body, or null for events we do not store (reactions, read receipts). */
export function fromWebhook(body: unknown): InboundMessage | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Json
  const event = str(b.event)
  const kind = event ? KIND_BY_EVENT[event] : undefined
  if (!kind) return null
  const channel = channelFromProvider(str(b.account_type))
  const externalAccountId = str(b.account_id)
  const chatId = str(b.chat_id)
  const messageId = str(b.message_id)
  if (!channel || !externalAccountId || !chatId || !messageId) return null

  const selfId = str((b.account_info as Json | undefined)?.user_id)
  const rawSender = (b.sender ?? {}) as Json
  const senderId = str(rawSender.attendee_provider_id) ?? ''
  const fromSelf = truthy(b.is_sender) || sameId(senderId, selfId)
  const sender = party(channel, senderId, str(rawSender.attendee_name), str(rawSender.attendee_profile_url), fromSelf)

  const seen = new Set<string>()
  const attendees: Party[] = []
  for (const a of Array.isArray(b.attendees) ? (b.attendees as Json[]) : []) {
    const id = str(a.attendee_provider_id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    attendees.push(party(channel, id, str(a.attendee_name), str(a.attendee_profile_url), sameId(id, selfId)))
  }
  if (senderId && !seen.has(senderId)) attendees.push(sender)

  const chatProviderId = str(b.provider_chat_id) ?? str(b.chat_provider_id)
  const others = attendees.filter((a) => !a.isSelf)
  const isGroup =
    typeof b.is_group === 'boolean' ? b.is_group : chatProviderId?.endsWith('@g.us') ? true : others.length > 1

  return {
    channel,
    externalAccountId,
    kind,
    chatId,
    chatName: str(b.chat_name) ?? str(b.subject) ?? null,
    isGroup,
    messageId,
    text: str(b.message),
    attachments: attachmentsOf(b.attachments),
    occurredAt: str(b.timestamp) ?? new Date().toISOString(),
    fromSelf,
    sender,
    attendees,
  }
}

/** Parties of a chat from the attendees endpoint. */
export function partiesFromAttendees(channel: MessagingChannel, attendees: UnipileAttendee[], selfId: string | null): Party[] {
  return attendees
    .filter((a) => str(a.provider_id))
    .map((a) => {
      const id = str(a.provider_id)!
      return party(channel, id, str(a.name), str(a.profile_url), truthy(a.is_self) || sameId(id, selfId))
    })
}

/** One message from the history pull, in the webhook's shape. Null for events and hidden rows. */
export function fromApiMessage(opts: {
  channel: MessagingChannel
  externalAccountId: string
  chat: UnipileChat
  parties: Party[]
  attendees: UnipileAttendee[]
  message: UnipileMessage
}): InboundMessage | null {
  const { channel, externalAccountId, chat, parties, attendees, message: m } = opts
  if (truthy(m.is_event) || truthy(m.hidden) || truthy(m.deleted)) return null
  const fromSelf = truthy(m.is_sender)
  const byAttendee = m.sender_attendee_id ? attendees.find((a) => a.id === m.sender_attendee_id) : undefined
  const senderProviderId = str(byAttendee?.provider_id) ?? str(m.sender_id) ?? ''
  const sender =
    parties.find((p) => p.providerId === senderProviderId) ??
    (fromSelf ? parties.find((p) => p.isSelf) : undefined) ??
    party(channel, senderProviderId, str(byAttendee?.name), null, fromSelf)
  const others = parties.filter((p) => !p.isSelf)
  return {
    channel,
    externalAccountId,
    kind: 'new',
    chatId: chat.id,
    chatName: str(chat.name),
    isGroup: chat.type === 1 || (str(chat.provider_id)?.endsWith('@g.us') ?? false) || others.length > 1,
    messageId: m.id,
    text: str(m.text),
    attachments: (m.attachments ?? []).map((a) => ({ type: str(a.type) ?? str(a.mimetype) ?? 'file', name: str(a.file_name) })),
    occurredAt: str(m.timestamp) ?? new Date().toISOString(),
    fromSelf,
    sender: { ...sender, isSelf: fromSelf },
    attendees: parties,
  }
}

/** account_status webhook: { AccountStatus: { account_id, account_type, message } }. */
export function accountStatusFromWebhook(body: unknown): { externalAccountId: string; message: string } | null {
  if (!body || typeof body !== 'object') return null
  const s = (body as Json).AccountStatus as Json | undefined
  const id = str(s?.account_id)
  const message = str(s?.message)
  return id && message ? { externalAccountId: id, message } : null
}

/** Unipile account status → ours. */
export function mapAccountStatus(message: string): { status: 'connected' | 'reconnect' | 'error' | 'disconnected'; detail: string | null } {
  switch (message.toUpperCase()) {
    case 'OK':
    case 'RECONNECTED':
    case 'SYNC_SUCCESS':
    case 'CREATION_SUCCESS':
      return { status: 'connected', detail: null }
    case 'CREDENTIALS':
      return { status: 'reconnect', detail: 'WhatsApp logged this device out. Scan the QR code again.' }
    case 'DELETED':
      return { status: 'disconnected', detail: 'Removed on the bridge.' }
    case 'STOPPED':
      return { status: 'error', detail: 'The bridge stopped this account. Reconnect to restart it.' }
    default:
      return { status: 'error', detail: `Bridge reported ${message}.` }
  }
}
