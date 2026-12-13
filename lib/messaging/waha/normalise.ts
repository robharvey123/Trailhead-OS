// WAHA payloads → InboundMessage. Pure: the webhook route and the history pull
// resolve privacy ids (@lid) to phone numbers first, then call fromWaha().
// Tested in normalise.test.ts.

import { whatsappPhone } from '../phone'
import type { InboundAttachment, InboundMessage, Party } from '../types'

type Json = Record<string, unknown>

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** WAHA ids come as strings or { _serialized } depending on the engine. */
export function serial(v: unknown): string | null {
  if (typeof v === 'string') return v || null
  if (v && typeof v === 'object') return str((v as Json)._serialized)
  return null
}

const isGroupJid = (jid: string) => jid.endsWith('@g.us')
const isLid = (jid: string | null | undefined): boolean => !!jid && jid.endsWith('@lid')
const skipChat = (jid: string) => jid.endsWith('@broadcast') || jid.endsWith('@newsletter') || jid === 'status@broadcast'

/**
 * The WhatsApp message key id, without the chat part WAHA prefixes. The same
 * message can arrive as 'false_123@lid_ABC' on a webhook and
 * 'false_447700900123@c.us_ABC' from history, so 'ABC' is the stable key.
 */
export function messageKey(id: string): string {
  const parts = id.split('_')
  return parts.length >= 3 && parts[2] ? parts[2] : id
}

/** Phone JIDs some engines put beside a @lid ('…Alt' fields). */
function altJids(p: Json): string[] {
  const d = (p._data ?? {}) as Json
  const key = (d.key ?? {}) as Json
  const info = (d.Info ?? {}) as Json
  return [key.remoteJidAlt, key.participantAlt, info.SenderAlt, info.ChatAlt, p.participantAlt]
    .map(str)
    .filter((v): v is string => !!v && !isLid(v))
}

export interface WahaContext {
  /** The account's own id (session me.id), e.g. 447000000001@c.us. */
  selfId: string | null
  /** @lid → phone JID, from the LIDs endpoint. */
  lidPhones: Map<string, string>
  chatName?: string | null
  /** The chat a history pull read this message from. Used when an own message has no usable 'to'. */
  chatId?: string | null
}

const EVENT_KIND: Record<string, InboundMessage['kind']> = {
  message: 'new',
  'message.any': 'new',
  'message.edited': 'edited',
  'message.revoked': 'deleted',
}

/** For a revoke the message lives in before/after. */
function messageBody(event: string, payload: Json): Json {
  if (event === 'message.revoked') return ((payload.before ?? payload.after ?? payload) as Json) || payload
  return payload
}

/** @lid ids in a payload that need a phone lookup before fromWaha(). */
export function lidsToResolve(event: string, payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const p = messageBody(event, payload as Json)
  if (altJids(p).length) return []
  return [str(p.from), str(p.to), str(p.participant), str(p.author)].filter((v): v is string => isLid(v))
}

/** Normalise a JID: phone form when we know it, '@s.whatsapp.net' → '@c.us'. */
function canonical(jid: string, ctx: WahaContext, alts: string[]): string {
  const resolved = isLid(jid) ? ctx.lidPhones.get(jid) ?? (alts.length === 1 ? alts[0] : jid) : jid
  return resolved.replace(/@s\.whatsapp\.net$/, '@c.us')
}

const digitsOf = (jid: string) => jid.split('@')[0].replace(/\D/g, '')

function party(id: string, name: string | null, isSelf: boolean): Party {
  return { providerId: id, name, phone: whatsappPhone(id), profileUrl: null, isSelf }
}

function attachmentsOf(p: Json): InboundAttachment[] {
  if (p.hasMedia !== true) return []
  const media = (p.media ?? {}) as Json
  const mime = str(media.mimetype)
  return [{ type: mime ? mime.split('/')[0] : 'media', name: str(media.filename) }]
}

export function fromWaha(event: string, payload: unknown, sessionName: string, ctx: WahaContext): InboundMessage | null {
  const kind = EVENT_KIND[event]
  if (!kind || !payload || typeof payload !== 'object') return null
  const outer = payload as Json
  const p = messageBody(event, outer)
  const rawId =
    event === 'message.revoked'
      ? str(outer.revokedMessageId) ?? serial(p.id)
      : event === 'message.edited'
        ? str(outer.editedMessageId) ?? serial(p.id)
        : serial(p.id)
  const from = str(p.from)
  const to = str(p.to)
  if (!rawId || !from) return null

  const fromMe = p.fromMe === true
  // An own message's chat is its 'to'. Some engines leave 'to' empty or set it
  // to our own number in history, which would file the chat under ourselves:
  // fall back to the chat the history pull came from.
  const selfDigits = ctx.selfId ? digitsOf(canonical(ctx.selfId, ctx, [])) : null
  const isSelfJid = (jid: string | null) => !!jid && !!selfDigits && !isGroupJid(jid) && digitsOf(canonical(jid, ctx, [])) === selfDigits
  const rawChat = fromMe ? (to && !isSelfJid(to) ? to : ctx.chatId ?? to ?? from) : from
  if (!rawChat || skipChat(rawChat)) return null
  const alts = altJids(p)
  const isGroup = isGroupJid(rawChat)
  const chatId = isGroup ? rawChat : canonical(rawChat, ctx, alts)

  const d = (p._data ?? {}) as Json
  const info = (d.Info ?? {}) as Json
  const pushName = str(d.notifyName) ?? str(d.pushName) ?? str(info.PushName) ?? str(p.notifyName)

  const self = ctx.selfId ? party(canonical(ctx.selfId, ctx, []), null, true) : null
  let sender: Party
  if (fromMe) sender = self ?? party('me', null, true)
  else {
    const raw = isGroup ? str(p.participant) ?? str(p.author) ?? '' : rawChat
    const id = isGroup && isLid(raw) ? ctx.lidPhones.get(raw) ?? raw : isGroup ? canonical(raw, ctx, []) : chatId
    sender = party(id, pushName, false)
  }

  const attendees: Party[] = []
  if (self) attendees.push(self)
  if (!isGroup) attendees.push(fromMe ? party(chatId, null, false) : sender)
  else if (!fromMe) attendees.push(sender)

  const ts = typeof p.timestamp === 'number' ? p.timestamp : Number(p.timestamp)
  const occurredAt = Number.isFinite(ts) && ts > 0 ? new Date(ts < 1e12 ? ts * 1000 : ts).toISOString() : new Date().toISOString()

  return {
    channel: 'whatsapp',
    externalAccountId: sessionName,
    kind,
    chatId,
    chatName: ctx.chatName ?? null,
    isGroup,
    messageId: messageKey(rawId),
    text: kind === 'deleted' ? null : str(p.body),
    attachments: attachmentsOf(p),
    occurredAt,
    fromSelf: fromMe,
    sender,
    attendees,
  }
}

/** session.status → our account status. */
export function mapSessionStatus(status: string, wasConnected: boolean): { status: 'pending' | 'connected' | 'reconnect' | 'error'; detail: string | null } | null {
  switch (status) {
    case 'WORKING':
      return { status: 'connected', detail: null }
    case 'SCAN_QR_CODE':
      return wasConnected
        ? { status: 'reconnect', detail: 'WhatsApp logged this device out. Reconnect and scan the QR code again.' }
        : { status: 'pending', detail: null }
    case 'FAILED':
      return { status: 'error', detail: 'The WhatsApp session failed on the server. Press Reconnect.' }
    case 'STOPPED':
      return { status: 'error', detail: 'The WhatsApp session is stopped on the server. Press Reconnect.' }
    default:
      return null // STARTING and friends: no change
  }
}
