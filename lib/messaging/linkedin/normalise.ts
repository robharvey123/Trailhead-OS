import type { InboundAttachment, InboundMessage, Party } from '../types'

// LinkedIn messaging objects, as the Chrome extension forwards them raw from
// LinkedIn's own web API (voyagerMessagingGraphQL). Normalising happens here,
// on the server, so a change in LinkedIn's shapes is fixed by a deploy and
// never needs the extension reinstalled. Field names follow LinkedIn's
// com.linkedin.messenger.* records.

export interface LiText {
  text?: string | null
}

export interface LiParticipant {
  entityUrn?: string | null
  participantType?: {
    member?: {
      profileUrl?: string | null
      firstName?: LiText | null
      lastName?: LiText | null
      headline?: LiText | null
    } | null
    organization?: { name?: LiText | null; pageUrl?: string | null } | null
    custom?: { name?: LiText | null } | null
    agent?: { name?: LiText | null } | null
  } | null
}

export interface LiRenderContent {
  file?: { name?: string | null; mediaType?: string | null } | null
  vectorImage?: unknown
  video?: unknown
  audio?: unknown
  externalMedia?: unknown
  forwardedMessageContent?: { forwardedBody?: LiText | null } | null
  hostUrnData?: unknown
  repliedMessageContent?: unknown
}

export interface LiMessage {
  entityUrn?: string | null
  body?: LiText | null
  subject?: string | null
  deliveredAt?: number | null
  sender?: LiParticipant | null
  messageBodyRenderFormat?: 'DEFAULT' | 'EDITED' | 'RECALLED' | 'SYSTEM' | string | null
  conversation?: { entityUrn?: string | null } | null
  backendConversationUrn?: string | null
  renderContent?: LiRenderContent[] | null
}

export interface LiConversation {
  entityUrn?: string | null
  title?: string | null
  groupChat?: boolean | null
  lastActivityAt?: number | null
  categories?: string[] | null
  conversationParticipants?: LiParticipant[] | null
  messages?: { elements?: LiMessage[] | null } | null
}

/** The account's own identity, from /voyager/api/me. */
export interface LiMe {
  memberId: string
  name: string | null
  handle: string | null
}

const MEMBER_ID = /fsd_profile:([^,)\s]+)/

/** The member id (ACoAA...) inside any participant or profile URN. */
export function memberIdOf(urn: string | null | undefined): string | null {
  return MEMBER_ID.exec(urn ?? '')?.[1] ?? null
}

/** Our own identity from the raw /voyager/api/me body. */
export function parseMe(raw: unknown): LiMe | null {
  const r = raw as {
    miniProfile?: { dashEntityUrn?: string; entityUrn?: string; firstName?: string; lastName?: string; publicIdentifier?: string }
    plainId?: number
  } | null
  const mp = r?.miniProfile
  const memberId = memberIdOf(mp?.dashEntityUrn) ?? (mp?.entityUrn ? mp.entityUrn.split(':').pop() ?? null : null)
  if (!memberId) return null
  const name = [mp?.firstName, mp?.lastName].filter(Boolean).join(' ').trim() || null
  return { memberId, name, handle: mp?.publicIdentifier || null }
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

function participantName(p: LiParticipant): string | null {
  const t = p.participantType
  if (t?.member) return clean(`${t.member.firstName?.text ?? ''} ${t.member.lastName?.text ?? ''}`) || null
  return clean(t?.organization?.name?.text ?? t?.custom?.name?.text ?? t?.agent?.name?.text) || null
}

/** A participant as a Party. Handles come from the extension's lookups (member id -> vanity name). */
export function toParty(p: LiParticipant, me: LiMe, handles: Record<string, string | null>): Party | null {
  const id = memberIdOf(p.entityUrn)
  if (!id) return null
  const member = p.participantType?.member
  return {
    providerId: id,
    name: participantName(p),
    phone: null,
    profileUrl: member?.profileUrl ?? p.participantType?.organization?.pageUrl ?? null,
    handle: id === me.memberId ? me.handle : handles[id] ?? null,
    headline: clean(member?.headline?.text) || null,
    isSelf: id === me.memberId,
  }
}

function attachmentsOf(m: LiMessage): InboundAttachment[] {
  const out: InboundAttachment[] = []
  for (const c of m.renderContent ?? []) {
    if (c.file) out.push({ type: 'document', name: c.file.name ?? null })
    else if (c.vectorImage) out.push({ type: 'image', name: null })
    else if (c.video) out.push({ type: 'video', name: null })
    else if (c.audio) out.push({ type: 'audio', name: null })
    else if (c.externalMedia) out.push({ type: 'gif', name: null })
  }
  return out
}

function textOf(m: LiMessage): string | null {
  const body = m.body?.text?.trim() || ''
  const subject = m.subject?.trim() || ''
  const forwarded = m.renderContent?.find((c) => c.forwardedMessageContent)?.forwardedMessageContent?.forwardedBody?.text?.trim() || ''
  const parts = [subject && subject !== body ? subject : '', body, forwarded ? `Forwarded: ${forwarded}` : ''].filter(Boolean)
  return parts.length ? parts.join('\n\n') : null
}

/** Which conversation a message belongs to. */
export function conversationUrnOf(m: LiMessage): string | null {
  return m.conversation?.entityUrn ?? m.backendConversationUrn ?? null
}

/**
 * One chat's messages as InboundMessages, oldest first. Shared posts, system
 * notices ("X accepted your invitation") and messages with nothing to show
 * are skipped. An edited message comes through as new (stored if missing)
 * then edited (text refreshed); a recalled one as deleted.
 */
export function fromLinkedIn(
  conv: LiConversation,
  messages: LiMessage[],
  me: LiMe,
  handles: Record<string, string | null> = {}
): InboundMessage[] {
  const chatId = conv.entityUrn
  if (!chatId) return []
  const attendees = (conv.conversationParticipants ?? []).map((p) => toParty(p, me, handles)).filter((p): p is Party => !!p)
  if (!attendees.some((a) => a.isSelf)) attendees.push({ providerId: me.memberId, name: me.name, phone: null, profileUrl: null, handle: me.handle, isSelf: true })
  const isGroup = !!conv.groupChat || attendees.filter((a) => !a.isSelf).length > 1
  const chatName = clean(conv.title) || null
  const byId = new Map(attendees.map((a) => [a.providerId, a]))

  const out: InboundMessage[] = []
  const seen = new Set<string>()
  const ordered = [...messages].sort((a, b) => (a.deliveredAt ?? 0) - (b.deliveredAt ?? 0))
  for (const m of ordered) {
    const id = m.entityUrn
    if (!id || seen.has(id) || !m.deliveredAt) continue
    seen.add(id)
    if (m.messageBodyRenderFormat === 'SYSTEM') continue
    const senderId = memberIdOf(m.sender?.entityUrn)
    if (!senderId) continue
    const sender = byId.get(senderId) ?? (m.sender ? toParty(m.sender, me, handles) : null)
    if (!sender) continue
    const base = {
      channel: 'linkedin' as const,
      externalAccountId: me.memberId,
      chatId,
      chatName,
      isGroup,
      messageId: id,
      occurredAt: new Date(m.deliveredAt).toISOString(),
      fromSelf: senderId === me.memberId,
      sender: { ...sender, isSelf: senderId === me.memberId },
      attendees,
    }
    if (m.messageBodyRenderFormat === 'RECALLED') {
      out.push({ ...base, kind: 'deleted', text: null, attachments: [] })
      continue
    }
    const text = textOf(m)
    const attachments = attachmentsOf(m)
    if (!text && attachments.length === 0) continue
    out.push({ ...base, kind: 'new', text, attachments })
    if (m.messageBodyRenderFormat === 'EDITED') out.push({ ...base, kind: 'edited', text, attachments })
  }
  return out
}

/** Conversations worth looking at: in the inbox, not spam, with at least one other person. */
export function isInboxConversation(conv: LiConversation): boolean {
  const cats = conv.categories ?? []
  if (cats.includes('SPAM')) return false
  return cats.length === 0 || cats.includes('INBOX') || cats.includes('PRIMARY_INBOX')
}
