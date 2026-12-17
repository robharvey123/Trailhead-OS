'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { EmailLog } from '@/lib/types'
import Modal from '@/components/ui/Modal'
import SafeEmailHtml from '../SafeEmailHtml'
import EmailOpenBadge from '@/components/os/inbox/EmailOpenBadge'
import InviteCard, { looksLikeInvite } from './InviteCard'
import ComposeModal from './ComposeModal'

type ContactOpt = { id: string; name: string; email: string | null; account_id: string | null }
type Named = { id: string; name: string }
type ComposeConfig = {
  title: string
  to?: string[]
  cc?: string[]
  subject: string
  body?: string
  threadId?: string
  attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>
}

function timeLabel(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return sameDay
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' })
}

function initials(name: string) {
  return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?'
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function arrayBufferToBase64(buf: ArrayBuffer) {
  let binary = ''
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')

/**
 * Reads an email conversation over the page that opened it (contact and account
 * activity feeds), so Rob never leaves the record. Slides in from the right on
 * desktop, fills the screen on a phone. Reply, reply all, forward and rich
 * compose work in place; "Open in Mail" is there for everything else.
 */
export default function ThreadPanel({
  threadId,
  subject: initialSubject,
  unread = false,
  contactId = null,
  accountId = null,
  contacts = [],
  accounts = [],
  selfEmails = [],
  signature = '',
  onClose,
  onChanged,
}: {
  threadId: string
  subject: string
  unread?: boolean
  /** The record the panel was opened from: replies are filed under it. */
  contactId?: string | null
  accountId?: string | null
  contacts?: ContactOpt[]
  accounts?: Named[]
  selfEmails?: string[]
  signature?: string
  onClose: () => void
  /** Something changed (sent, marked read): the page should refresh its feed. */
  onChanged?: () => void
}) {
  const [messages, setMessages] = useState<EmailLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentNote, setSentNote] = useState('')
  const [compose, setCompose] = useState<ComposeConfig | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const changedRef = useRef(false)

  const subject = messages[0]?.subject || initialSubject || '(no subject)'
  const threadAccountId = messages.find((m) => m.account_id)?.account_id ?? accountId
  const self = new Set(selfEmails.map((e) => e.toLowerCase()))

  async function load() {
    const { messages: msgs } = await apiFetch<{ messages: EmailLog[] }>(`/api/inbox/${encodeURIComponent(threadId)}`)
    setMessages(msgs)
    return msgs
  }

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    load()
      .then(() => {
        if (!live) return
        // Land on the latest message, like Mail does.
        requestAnimationFrame(() => {
          const el = bodyRef.current?.querySelector('[data-latest]')
          el?.scrollIntoView({ block: 'start' })
        })
      })
      .catch((err) => { if (live) setError(err instanceof Error ? err.message : 'Failed to open email') })
      .finally(() => { if (live) setLoading(false) })
    if (unread) {
      void fetch(`/api/inbox/${encodeURIComponent(threadId)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read' }),
      }).then((r) => { if (r.ok) changedRef.current = true })
    }
    return () => { live = false }
    // Opening a thread is keyed on its id alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId])

  function close() {
    if (changedRef.current) onChanged?.()
    onClose()
  }

  function recipients(replyAll: boolean) {
    const last = messages[messages.length - 1]
    if (!last) return { to: '', cc: [] as string[] }
    const to = last.direction === 'inbound'
      ? last.from_address
      : (last.to_addresses ?? []).find((e) => !self.has(e.toLowerCase())) ?? last.to_addresses?.[0] ?? ''
    if (!replyAll) return { to, cc: [] as string[] }
    const everyone = [last.from_address, ...(last.to_addresses ?? []), ...(last.cc_addresses ?? [])]
    const cc = Array.from(new Set(everyone.map((e) => e.trim().toLowerCase())))
      .filter((e) => e && e !== to.toLowerCase() && !self.has(e))
    return { to, cc }
  }

  const reSubject = subject.startsWith('Re:') ? subject : `Re: ${subject}`
  const canReplyAll = recipients(true).cc.length > 0

  async function sendReply(replyAll: boolean) {
    const { to, cc } = recipients(replyAll)
    if (!to || !reply.trim()) return
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/gmail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          cc: cc.length ? cc.join(',') : undefined,
          subject: reSubject,
          body: escapeHtml(reply) + (signature ? `<br><br>${signature}` : ''),
          reply_to_message_id: threadId,
          account_id: threadAccountId,
          contact_id: contactId,
        }),
      })
      setReply('')
      setSentNote('Reply sent')
      changedRef.current = true
      await load().catch(() => undefined)
      requestAnimationFrame(() => bodyRef.current?.querySelector('[data-latest]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply')
    } finally {
      setBusy(false)
    }
  }

  function openRichReply(replyAll: boolean) {
    const { to, cc } = recipients(replyAll)
    setCompose({ title: replyAll ? 'Reply all' : 'Reply', to: to ? [to] : [], cc, subject: reSubject, body: reply, threadId })
    setReply('')
  }

  async function forward() {
    const last = messages[messages.length - 1]
    if (!last) return
    const when = last.received_at || last.sent_at || last.created_at
    const quoted = [
      '', '',
      '---------- Forwarded message ----------',
      `From: ${last.from_name || last.from_address} <${last.from_address}>`,
      `Date: ${when ? new Date(when).toLocaleString('en-GB') : ''}`,
      `Subject: ${subject}`,
      `To: ${(last.to_addresses ?? []).join(', ')}`,
      '',
      last.body_text || last.snippet || '',
    ].join('\n')
    setBusy(true)
    setError('')
    try {
      const attachments = await Promise.all(
        (last.attachments ?? []).map(async (a) => {
          const res = await fetch(`/api/gmail/attachments/${last.gmail_message_id}/${a.attachment_id}`)
          if (!res.ok) throw new Error('Failed to fetch attachment')
          return { filename: a.filename, contentType: a.mime_type, dataBase64: arrayBufferToBase64(await res.arrayBuffer()) }
        }),
      )
      setCompose({ title: 'Forward', subject: subject.startsWith('Fwd:') ? subject : `Fwd: ${subject}`, body: quoted, attachments })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare forward')
    } finally {
      setBusy(false)
    }
  }

  const allOpen = messages.length <= 1 || messages.slice(0, -1).every((m) => expanded.has(m.id))

  return (
    <>
      <Modal
        open
        onClose={close}
        title={subject}
        placement="right"
        closeLabel="Close email"
        panelClassName="thread-panel flex h-[100dvh] w-full flex-col border-l border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)] sm:w-[min(760px,94vw)]"
      >
        <header className="flex items-start gap-2 border-b border-[var(--border)] px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] sm:px-6 sm:pt-4">
          <button type="button" className="btn btn-ghost btn-sm -ml-2 shrink-0" onClick={close} aria-label="Close email">
            <span aria-hidden="true" className="sm:hidden">‹ Back</span>
            <span aria-hidden="true" className="hidden sm:inline">✕</span>
          </button>
          <div className="min-w-0 flex-1 pt-1">
            <h2 className="text-lg font-semibold leading-snug text-[color:var(--text)] [overflow-wrap:anywhere]">{subject}</h2>
            {messages.length > 1 ? <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{messages.length} messages</p> : null}
          </div>
        </header>

        <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[var(--border)] px-4 py-2 sm:px-6">
          {/* On a phone the reply bar at the bottom covers these. */}
          <span className="hidden gap-1.5 sm:flex">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openRichReply(false)} disabled={!messages.length}>Reply</button>
            {canReplyAll ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => openRichReply(true)}>Reply all</button> : null}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={forward} disabled={busy || !messages.length}>Forward</button>
          {messages.length > 1 ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setExpanded(allOpen ? new Set() : new Set(messages.map((m) => m.id)))}
            >
              {allOpen ? 'Collapse earlier' : 'Expand all'}
            </button>
          ) : null}
          <Link href={`/inbox?thread=${encodeURIComponent(threadId)}`} className="btn btn-ghost btn-sm ml-auto no-underline">Open in Mail</Link>
        </div>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6">
          {loading && !messages.length ? (
            <div className="space-y-3 py-6" aria-hidden>
              <div className="h-4 w-1/3 animate-pulse rounded-pill bg-[var(--surface-3)]" />
              <div className="h-3 w-full animate-pulse rounded-pill bg-[var(--surface-3)]" />
              <div className="h-3 w-5/6 animate-pulse rounded-pill bg-[var(--surface-3)]" />
              <div className="h-3 w-2/3 animate-pulse rounded-pill bg-[var(--surface-3)]" />
            </div>
          ) : null}
          {!loading && !messages.length && !error ? (
            <p className="py-6 text-sm text-[color:var(--text-3)]">This conversation has no stored messages.</p>
          ) : null}
          {messages.map((m, idx) => {
            const latest = idx === messages.length - 1
            const when = m.received_at || m.sent_at
            if (!latest && !expanded.has(m.id)) {
              return (
                <button type="button" className="message message-folded" key={m.id} onClick={() => setExpanded((s) => new Set(s).add(m.id))}>
                  <span className="msg-from">{m.from_name || m.from_address}</span>
                  <span className="msg-fold-snippet">{m.snippet}</span>
                  <span className="msg-time">{when ? timeLabel(when) : ''}</span>
                </button>
              )
            }
            return (
              <div className="message" key={m.id} {...(latest ? { 'data-latest': '' } : {})}>
                <div className="message-head">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-[13px] font-bold ${m.direction === 'outbound' ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--accent-dim)] text-[var(--accent-strong)]'}`}>
                    {initials(m.from_name || m.from_address)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="msg-from truncate">{m.from_name || m.from_address}</div>
                    <div className="msg-to truncate">
                      to {m.to_addresses?.join(', ') || '—'}
                      {m.cc_addresses?.length ? `, cc ${m.cc_addresses.join(', ')}` : ''}
                    </div>
                  </div>
                  <div className="msg-time shrink-0">{when ? timeLabel(when) : ''}</div>
                </div>
                <div className="msg-body">
                  {m.gmail_message_id && looksLikeInvite(m) ? <InviteCard messageId={m.gmail_message_id} /> : null}
                  {m.body_html
                    ? <SafeEmailHtml html={m.body_html} />
                    : m.body_text
                      ? <pre className="whitespace-pre-wrap font-sans">{m.body_text}</pre>
                      : <span className="text-[color:var(--text-3)]">{m.snippet || '(no content)'}</span>}
                </div>
                <EmailOpenBadge message={m} />
                {(m.attachments ?? []).length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.attachments!.map((a) => (
                      <a
                        key={a.attachment_id}
                        className="tag-chip grey"
                        href={`/api/gmail/attachments/${m.gmail_message_id}/${a.attachment_id}`}
                        download={a.filename}
                      >
                        📎 {a.filename}{a.size_bytes ? ` · ${formatSize(a.size_bytes)}` : ''}
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          })}
          <div className="h-4" />
        </div>

        <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 sm:px-6">
          {error ? <p className="mb-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}
          {sentNote && !reply ? <p className="mb-2 text-sm text-[color:var(--green-strong)]">{sentNote}</p> : null}
          <textarea
            className={`reply-input ${reply ? 'has-text' : ''}`}
            placeholder="Reply…"
            value={reply}
            onChange={(e) => { setReply(e.target.value); setSentNote('') }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void sendReply(false) }
            }}
            disabled={!messages.length}
          />
          <div className="reply-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openRichReply(false)} disabled={!messages.length} title="Rich-text compose">
              ⤢<span className="hidden sm:inline"> Pop out</span>
            </button>
            {canReplyAll ? (
              <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => sendReply(true)} disabled={busy || !reply.trim()}>Reply all</button>
            ) : null}
            <button type="button" className={`btn btn-primary btn-sm ${canReplyAll ? '' : 'ml-auto'}`} onClick={() => sendReply(false)} disabled={busy || !reply.trim()}>
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      </Modal>

      {compose ? (
        <ComposeModal
          title={compose.title}
          contacts={contacts}
          accounts={accounts}
          initialTo={compose.to ?? []}
          initialCc={compose.cc ?? []}
          initialSubject={compose.subject}
          initialBody={compose.body}
          initialAttachments={compose.attachments}
          threadId={compose.threadId}
          accountId={threadAccountId}
          signature={signature}
          onClose={() => setCompose(null)}
          onSent={() => {
            setCompose(null)
            setSentNote(compose.title === 'Forward' ? 'Forwarded' : 'Reply sent')
            changedRef.current = true
            void load().catch(() => undefined)
          }}
        />
      ) : null}
    </>
  )
}
