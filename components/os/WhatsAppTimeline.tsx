'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import EntityCombobox from './EntityCombobox'
import WhatsAppImportModal from './WhatsAppImportModal'
import { apiFetch } from '@/lib/api-fetch'
import { WORKSTREAM_COLOURS } from '@/lib/workstreams'
import { useLiveWhatsApp } from '@/lib/messaging/use-live-whatsapp'
import type { WhatsAppConversationWithMessages, WhatsAppMessage, WhatsAppParticipantWithContact } from '@/lib/types'

// Conversation-scoped WhatsApp timeline for contact, account and engagement
// detail pages. Group chats get sender attribution on every bubble, the way
// WhatsApp does it: a stable colour per participant, name above the bubble,
// your own messages right-aligned and accented.

const COLLAPSED_LIMIT = 50
// Bubbles longer than this render clamped with a per-bubble "Show more". Purely visual.
const CLAMP_CHARS = 600

// Stable per-participant colours (type / tinted ground). They only tell senders
// apart, so they reuse the ink and dim pairs of the one data-colour map in
// lib/workstreams.ts. No hex is written here. Blue is left out: it marks "you".
const PALETTE: [string, string][] = (
  ['brand-sales', 'ecommerce', 'app-dev', 'consulting', 'mvp-cricket'] as const
).map((key) => [WORKSTREAM_COLOURS[key].ink, WORKSTREAM_COLOURS[key].dim])
function colourFor(id: string): [string, string] {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

function dayKey(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
}
function fmtTime(m: WhatsAppMessage) {
  const d = new Date(m.occurred_at)
  if (m.occurred_at_precision === 'day') return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  // Never render an approximate timestamp as though it were exact.
  return m.occurred_at_precision === 'minute' ? `~${t}` : t
}
function fmtDate(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

type Props = {
  conversations: WhatsAppConversationWithMessages[]
  contactId?: string | null
  accountId?: string | null
  engagementId?: string | null
  title?: string
  description?: string
}

export default function WhatsAppTimeline({ conversations, contactId, accountId, engagementId, title = 'WhatsApp', description = 'Chat exports and live-captured exchanges. Nothing here is client-visible.' }: Props) {
  const router = useRouter()
  const [importOpen, setImportOpen] = useState(false)

  return (
    <div className="os-card rounded-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[color:var(--text)]">{title}</h2>
          <p className="text-sm text-[color:var(--text-2)]">{description}</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setImportOpen(true)}>
          Import chat export
        </button>
      </div>

      {conversations.length === 0 ? (
        <div className="mt-4 rounded-card border border-dashed border-[var(--border)] px-4 py-8 text-sm text-[color:var(--text-2)]">
          No WhatsApp conversations yet. Export a chat from the phone (without media) and import it here, or let Cowork capture exchanges live.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {conversations.map((c, i) => (
            <ConversationPanel key={c.id} conversation={c} defaultExpanded={i === 0} onChanged={() => router.refresh()} />
          ))}
        </div>
      )}

      {importOpen ? (
        <WhatsAppImportModal
          defaultAccountId={accountId ?? null}
          defaultEngagementId={engagementId ?? null}
          defaultContactId={contactId ?? null}
          onClose={() => setImportOpen(false)}
          onImported={() => router.refresh()}
        />
      ) : null}
    </div>
  )
}

export function ConversationPanel({ conversation, defaultExpanded, onChanged }: { conversation: WhatsAppConversationWithMessages; defaultExpanded: boolean; onChanged: () => void }) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [showAll, setShowAll] = useState(false)
  // Scroll region. Opens at the newest message; "Load earlier" keeps the reader
  // in place by restoring the distance from the bottom after the slice grows.
  const scrollRef = useRef<HTMLDivElement>(null)
  const restoreFromBottom = useRef<number | null>(null)
  const didInitialScroll = useRef(false)
  const [showParticipants, setShowParticipants] = useState(false)
  const [participants, setParticipants] = useState(conversation.participants)
  const [messages, setMessages] = useState(conversation.messages)
  const [error, setError] = useState('')
  const [linking, setLinking] = useState<string | null>(null)
  const [account, setAccount] = useState(conversation.account)
  const [filingAccount, setFilingAccount] = useState(false)
  // Live bridge chats can be replied to from here, one chat at a time.
  const canReply = !!conversation.wa_chat_id?.startsWith('waha:')
  const isLinkedIn = conversation.channel === 'linkedin'
  const linkedInThread = isLinkedIn ? linkedInThreadUrl(conversation.wa_chat_id) : null
  const stickToBottom = useRef(false)

  const byId = useMemo(() => new Map(participants.map((p) => [p.id, p])), [participants])
  const visible = useMemo(() => {
    // Stored newest-first; render oldest-first, most recent N.
    const slice = showAll ? messages : messages.slice(0, COLLAPSED_LIMIT)
    return [...slice].reverse()
  }, [messages, showAll])

  const groups = useMemo(() => {
    const out: Array<{ day: string; items: WhatsAppMessage[] }> = []
    for (const m of visible) {
      const day = dayKey(m.occurred_at)
      const last = out[out.length - 1]
      if (last && last.day === day) last.items.push(m)
      else out.push({ day, items: [m] })
    }
    return out
  }, [visible])

  // Runs after the visible slice is rendered — never against the raw array.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      didInitialScroll.current = false
      return
    }
    if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight
      stickToBottom.current = false
    } else if (restoreFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - restoreFromBottom.current
      restoreFromBottom.current = null
    } else if (!didInitialScroll.current) {
      el.scrollTop = el.scrollHeight
      didInitialScroll.current = true
    }
  }, [visible, expanded])

  // Live: replies land without a page refresh. Messages are held in local state
  // (seeded from props), so a router.refresh() alone never reached an open chat.
  const inFlight = useRef(false)
  const lastPull = useRef(0)
  const pullLatest = useCallback(async () => {
    if (inFlight.current || Date.now() - lastPull.current < 1000) return
    inFlight.current = true
    lastPull.current = Date.now()
    try {
      const loaded = messages.filter((m) => !m.id.startsWith('pending-')).length
      const limit = Math.min(500, Math.max(COLLAPSED_LIMIT, loaded))
      const { messages: fresh } = await apiFetch<{ messages: WhatsAppMessage[] }>(`/api/whatsapp/conversations/${conversation.id}?limit=${limit}`)
      const el = scrollRef.current
      const nearBottom = !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 120
      setMessages((cur) => {
        // Keep an optimistic "pending" bubble until its synced copy arrives.
        const outbound = new Set(fresh.filter((m) => m.direction === 'outbound').map((m) => (m.body ?? '').trim()))
        const pending = cur.filter((m) => m.id.startsWith('pending-') && !outbound.has((m.body ?? '').trim()))
        // Older pages already loaded with "Load earlier" stay below the fresh slice.
        const oldest = fresh.length ? fresh[fresh.length - 1].occurred_at : null
        const freshIds = new Set(fresh.map((m) => m.id))
        const older = oldest ? cur.filter((m) => !m.id.startsWith('pending-') && !freshIds.has(m.id) && m.occurred_at < oldest) : []
        const next = [...pending, ...fresh, ...older]
        const same = next.length === cur.length && next.every((m, i) => m.id === cur[i].id && m.updated_at === cur[i].updated_at)
        if (same) return cur
        if (nearBottom) stickToBottom.current = true
        return next
      })
    } catch {
      // Quiet: the next event, poll or focus tries again.
    } finally {
      inFlight.current = false
    }
  }, [conversation.id, messages])
  const live = useLiveWhatsApp(() => { void pullLatest() }, { conversationId: conversation.id, enabled: expanded })

  function loadEarlier() {
    const el = scrollRef.current
    restoreFromBottom.current = el ? el.scrollHeight - el.scrollTop : null
    setShowAll(true)
  }

  async function linkParticipant(participantId: string, contactId: string | null) {
    setError('')
    try {
      const { participant } = await apiFetch<{ participant: WhatsAppParticipantWithContact }>(`/api/whatsapp/participants/${participantId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId }),
      })
      setParticipants((cur) => cur.map((p) => (p.id === participantId ? { ...p, ...participant } : p)))
      setLinking(null)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link contact')
    }
  }

  /** File the whole chat (typically a group) under an account, so it shows on that account's Activity. */
  async function fileUnderAccount(accountId: string | null, accountName: string) {
    setError('')
    try {
      await apiFetch(`/api/whatsapp/conversations/${conversation.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accountId }),
      })
      setAccount(accountId ? { id: accountId, name: accountName } : null)
      setFilingAccount(false)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link account')
    }
  }

  async function confirmSent(messageId: string) {
    setError('')
    try {
      await apiFetch(`/api/whatsapp/messages/${messageId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_draft: false }),
      })
      setMessages((cur) => cur.map((m) => (m.id === messageId ? { ...m, is_draft: false } : m)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm')
    }
  }

  async function discardDraft(messageId: string) {
    setError('')
    try {
      await apiFetch(`/api/whatsapp/messages/${messageId}`, { method: 'DELETE' })
      setMessages((cur) => cur.filter((m) => m.id !== messageId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to discard draft')
    }
  }

  function onSent(message: WhatsAppMessage | null, text: string) {
    stickToBottom.current = true
    const now = new Date().toISOString()
    // No id back from WhatsApp: show it now; the synced copy replaces it on refresh.
    const row: WhatsAppMessage = message ?? {
      id: `pending-${now}`,
      wa_message_id: '',
      conversation_id: conversation.id,
      sender_participant_id: null,
      direction: 'outbound',
      wa_id: null,
      display_name: 'You',
      contact_id: null,
      account_id: conversation.account_id,
      engagement_id: null,
      type: 'text',
      body: text,
      media_filename: null,
      source: 'live_bridge',
      is_personal: false,
      client_visible: false,
      is_draft: false,
      occurred_at: now,
      occurred_at_precision: 'exact',
      revoked_at: null,
      edited_at: null,
      import_batch_id: null,
      created_at: now,
      updated_at: now,
    }
    setMessages((cur) => (cur.some((m) => m.id === row.id) ? cur : [row, ...cur]))
  }

  const hidden = messages.length - Math.min(messages.length, COLLAPSED_LIMIT)

  return (
    <div className="rounded-card border border-[var(--border)] bg-[var(--surface-2)]">
      <div className={`flex flex-wrap items-start justify-between gap-3 px-4 py-3 ${expanded ? 'border-b border-[var(--border)]' : ''}`}>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[color:var(--text-3)]">{expanded ? '▾' : '▸'}</span>
            <p className="truncate text-sm font-semibold text-[color:var(--text)]">{conversation.title}</p>
            {isLinkedIn ? <span className="rounded-pill border border-[var(--border)] px-2 py-0.5 text-[11px] text-[color:var(--text-2)]">LinkedIn</span> : null}
            <span className="rounded-pill border border-[var(--border)] px-2 py-0.5 text-[11px] text-[color:var(--text-2)]">
              {conversation.is_group ? `Group · ${participants.length}` : '1:1'}
            </span>
            {conversation.is_personal ? <span className="rounded-pill border border-[var(--border)] px-2 py-0.5 text-[11px] text-[color:var(--text-2)]">Personal number</span> : null}
            <span className="rounded-pill border border-[var(--border)] px-2 py-0.5 text-[11px] text-[color:var(--text-2)]">{conversation.message_count} messages</span>
            {expanded && live === 'live' ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[color:var(--text-3)]" title="New messages appear here as they arrive">
                <span className="inline-block h-1.5 w-1.5 rounded-pill bg-[var(--green)]" />
                Live
              </span>
            ) : null}
            {!expanded && conversation.last_message_at ? <span className="text-[11px] text-[color:var(--text-3)]">last {fmtDate(conversation.last_message_at)}</span> : null}
          </div>
          <p className="mt-1 text-xs text-[color:var(--text-2)]">
            {account ? <Link className="underline-offset-2 hover:underline" href={`/crm/accounts/${account.id}`}>{account.name}</Link> : 'No account'}
            {' · '}
            {conversation.engagement ? <Link className="underline-offset-2 hover:underline" href={`/engagements/${conversation.engagement.id}`}>{conversation.engagement.code ?? conversation.engagement.name}</Link> : 'No engagement'}
          </p>
        </button>
        {expanded ? (
          <div className="flex items-center gap-1">
            {linkedInThread ? (
              <a className="btn btn-ghost btn-sm" href={linkedInThread} target="_blank" rel="noopener noreferrer">
                Reply on LinkedIn ↗
              </a>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilingAccount((v) => !v)}>
              {account ? 'Change account' : 'Link to account'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowParticipants((v) => !v)}>
              {showParticipants ? 'Hide participants' : 'Participants'}
            </button>
          </div>
        ) : null}
      </div>

      {expanded && filingAccount ? (
        <div className="border-b border-[var(--border)] px-4 py-3">
          <p className="mb-2 text-xs text-[color:var(--text-2)]">
            File this {conversation.is_group ? 'group' : 'chat'} under an account. It then shows in that account&apos;s Activity as well as on each linked contact.
          </p>
          <div className="max-w-sm">
            <EntityCombobox
              label="Account"
              entity="account"
              value={account?.id ?? ''}
              selectedLabel={account?.name ?? ''}
              clearable
              onChange={(opt) => void fileUnderAccount(opt.id || null, opt.label ?? '')}
            />
          </div>
        </div>
      ) : null}

      {expanded && showParticipants ? (
        <div className="border-b border-[var(--border)] px-4 py-3">
          <p className="os-label mb-2">Who was in the room</p>
          <ul className="space-y-2">
            {participants.map((p) => {
              const [fg] = colourFor(p.id)
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="inline-block h-2.5 w-2.5 rounded-pill" style={{ background: fg }} />
                  <span className="font-medium text-[color:var(--text)]">{p.display_name}</span>
                  {p.is_self ? <span className="text-xs text-[color:var(--text-2)]">(you)</span> : null}
                  {p.contact ? (
                    <Link href={`/crm/contacts/${p.contact.id}`} className="text-xs text-[color:var(--accent-strong)] hover:underline">
                      {p.contact.name}
                    </Link>
                  ) : (
                    <span className="text-xs text-[color:var(--text-3)]">unmapped</span>
                  )}
                  <span className="text-xs text-[color:var(--text-3)]">
                    {p.joined_at ? `joined ${fmtDate(p.joined_at)}` : ''}
                    {p.left_at ? ` · left ${fmtDate(p.left_at)}` : ''}
                  </span>
                  {!p.is_self ? (
                    <button type="button" className="text-xs text-[color:var(--accent-strong)] hover:underline" onClick={() => setLinking(linking === p.id ? null : p.id)}>
                      {p.contact ? 'change' : 'link to contact'}
                    </button>
                  ) : null}
                  {linking === p.id ? (
                    <div className="w-full max-w-sm pt-1">
                      <EntityCombobox
                        label="Contact"
                        entity="contact"
                        value={p.contact_id ?? ''}
                        selectedLabel={p.contact?.name ?? ''}
                        clearable
                        onChange={(opt) => void linkParticipant(p.id, opt.id || null)}
                      />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {expanded ? (
      <div ref={scrollRef} className="h-[min(60vh,520px)] overflow-y-auto overscroll-contain px-4 py-3">
        {hidden > 0 && !showAll ? (
          <button type="button" className="mb-3 w-full rounded-control border border-dashed border-[var(--border)] py-2 text-xs text-[color:var(--text-2)] hover:border-[var(--accent)]" onClick={loadEarlier}>
            Load {hidden} earlier message{hidden === 1 ? '' : 's'}
          </button>
        ) : null}

        {groups.map((g) => (
          <div key={g.day} className="mb-3">
            <div className="os-label sticky top-0 z-10 -mx-4 bg-[var(--surface-2)] px-4 py-1.5 text-center">{g.day}</div>
            <div className="space-y-1.5">
              {g.items.map((m) => (
                <Bubble
                  key={m.id}
                  message={m}
                  participant={m.sender_participant_id ? byId.get(m.sender_participant_id) ?? null : null}
                  isGroup={conversation.is_group}
                  onLink={(pid) => {
                    setShowParticipants(true)
                    setLinking(pid)
                  }}
                  onConfirm={() => void confirmSent(m.id)}
                  onDiscard={() => void discardDraft(m.id)}
                />
              ))}
            </div>
          </div>
        ))}

        {messages.length === 0 ? <p className="text-sm text-[color:var(--text-2)]">No messages yet.</p> : null}
        {error ? <p className="mt-2 text-xs text-[color:var(--red-strong)]">{error}</p> : null}
      </div>
      ) : null}

      {expanded && canReply ? (
        <div className="border-t border-[var(--border)] px-4 py-3">
          <WhatsAppComposer target={{ conversationId: conversation.id }} placeholder={conversation.is_group ? `Message ${conversation.title}` : 'Reply on WhatsApp'} onSent={onSent} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * One message to one chat over the live WhatsApp bridge. Enter sends,
 * Shift+Enter adds a line. Sends as you, from your own number.
 */
export function WhatsAppComposer({
  target,
  placeholder = 'Message on WhatsApp',
  autoFocus,
  onSent,
}: {
  target: { conversationId: string } | { contactId: string }
  placeholder?: string
  autoFocus?: boolean
  onSent: (message: WhatsAppMessage | null, text: string, conversationId: string | null) => void
}) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  async function send() {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setError('')
    try {
      const res = await apiFetch<{ conversationId: string | null; message: WhatsAppMessage | null }>('/api/messaging/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, text: body }),
      })
      setText('')
      onSent(res.message, body, res.conversationId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setSending(false)
    }
  }

  return (
    <div>
      <div className="flex items-end gap-2">
        <textarea
          className="os-input min-h-[40px] flex-1 resize-none py-2 text-sm"
          rows={Math.min(6, Math.max(1, text.split('\n').length))}
          value={text}
          maxLength={4096}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={sending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <button type="button" className="btn btn-primary btn-sm h-10" disabled={sending || !text.trim()} onClick={() => void send()}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {error ? <p className="mt-1.5 text-xs text-[color:var(--red-strong)]">{error}</p> : null}
      <p className="mt-1 text-[11px] text-[color:var(--text-3)]">Sends from your WhatsApp to this chat only. Enter to send, Shift+Enter for a new line.</p>
    </div>
  )
}

function Bubble({
  message: m,
  participant,
  isGroup,
  onLink,
  onConfirm,
  onDiscard,
}: {
  message: WhatsAppMessage
  participant: WhatsAppParticipantWithContact | null
  isGroup: boolean
  onLink: (participantId: string) => void
  onConfirm: () => void
  onDiscard: () => void
}) {
  const self = participant?.is_self ?? m.direction === 'outbound'
  const [fg, bg] = participant ? colourFor(participant.id) : ['var(--text-2)', 'transparent']
  const name = participant?.display_name ?? m.display_name ?? 'Unknown'
  // Clamp on render only; nothing about display touches what is stored.
  const isLong = (m.body?.length ?? 0) > CLAMP_CHARS
  const [showMore, setShowMore] = useState(false)

  if (m.type === 'system') {
    return <p className="text-center text-[11px] italic text-[color:var(--text-3)]">{m.body}</p>
  }

  return (
    <div className={`flex ${self ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[85%] rounded-card px-3 py-2 text-sm ${self ? 'rounded-br-control' : 'rounded-bl-control'} ${m.is_draft ? 'border border-dashed opacity-75' : 'border'}`}
        style={{
          background: self ? 'var(--accent-dim)' : bg || 'var(--surface-2)',
          borderColor: m.is_draft ? fg : 'var(--border)',
        }}
      >
        {isGroup || !self ? (
          <div className="mb-0.5 flex items-center gap-2 text-[11px] font-semibold" style={{ color: self ? 'var(--accent-strong)' : fg }}>
            <span>{self ? 'You' : name}</span>
            {!self && participant && !participant.contact ? (
              <button type="button" className="font-normal text-[color:var(--text-3)] underline-offset-2 hover:underline" onClick={() => onLink(participant.id)}>
                link to contact
              </button>
            ) : null}
            {!self && participant?.contact ? (
              <Link href={`/crm/contacts/${participant.contact.id}`} className="font-normal text-[color:var(--text-3)] hover:underline">
                {participant.contact.name !== name ? participant.contact.name : ''}
              </Link>
            ) : null}
          </div>
        ) : null}

        {m.revoked_at ? (
          <p className="italic text-[color:var(--text-3)]">message deleted</p>
        ) : m.type === 'media' ? (
          <p className="italic text-[color:var(--text-2)]">
            {m.media_filename ? `📎 ${m.media_filename}` : `📷 ${m.body || 'media'}`}
            <span className="text-[11px] text-[color:var(--text-3)]"> — not imported</span>
          </p>
        ) : (
          <>
            <p className={`whitespace-pre-wrap break-words text-[color:var(--text)] ${isLong && !showMore ? 'line-clamp-[12]' : ''}`}>{m.body}</p>
            {isLong ? (
              <button type="button" className="mt-1 text-[11px] text-[color:var(--accent-strong)] hover:underline" onClick={() => setShowMore((v) => !v)}>
                {showMore ? 'Show less' : 'Show more'}
              </button>
            ) : null}
          </>
        )}

        <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-[color:var(--text-3)]">
          {m.is_draft ? (
            <>
              <span className="rounded-pill border border-dashed px-1.5 py-px" style={{ borderColor: fg, color: fg }}>
                draft, not sent
              </span>
              <button type="button" title="Confirm this was sent" className="hover:text-[color:var(--accent-strong)]" onClick={onConfirm}>
                ✓ sent
              </button>
              <button type="button" title="Discard draft" className="hover:text-[color:var(--red-strong)]" onClick={onDiscard}>
                ✕
              </button>
            </>
          ) : null}
          {m.source === 'cowork_capture' && !m.is_draft ? <span title="Captured live by Cowork; a later export supersedes it">live</span> : null}
          {m.source === 'live_bridge' ? <span title="Synced live from your WhatsApp or LinkedIn. Only you can see it.">synced</span> : null}
          {m.edited_at ? <span className="rounded-pill border border-[var(--border)] px-1.5 py-px text-[color:var(--text-3)]">edited</span> : null}
          <span>{fmtTime(m)}</span>
        </div>
      </div>
    </div>
  )
}

/** linkedin.com/messaging/thread/<id>/ from a stored 'li:urn:li:msg_conversation:(<profile>,<id>)' key. */
export function linkedInThreadUrl(chatKey: string | null | undefined): string | null {
  const m = /,([^,()]+)\)$/.exec(chatKey ?? '')
  return m ? `https://www.linkedin.com/messaging/thread/${encodeURIComponent(m[1])}/` : 'https://www.linkedin.com/messaging/'
}
