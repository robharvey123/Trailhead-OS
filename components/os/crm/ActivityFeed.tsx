'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FollowUpPrompt } from './Reminders'
import SyncMailButton from '../SyncMailButton'
import MeetingNoteRematch from '../MeetingNoteRematch'
import WhatsAppImportModal from '../WhatsAppImportModal'
import { ConversationPanel } from '../WhatsAppTimeline'
import ThreadPanel from '../inbox/ThreadPanel'
import MeetingPanel from '../meetings/MeetingPanel'
import { useLiveWhatsApp } from '@/lib/messaging/use-live-whatsapp'
import { MEETING_SOURCE_LABELS, fmtDuration } from '@/lib/meetings/view'
import {
  FEED_GROUP_LABELS,
  bucketLabel,
  countByGroup,
  itemTime,
  mdSnippet,
  splitEntry,
  type FeedGroup,
  type FeedItem,
} from '@/lib/crm/activity'
import type { Touchpoint, TouchpointType } from '@/lib/types'

/**
 * The one history block on contact and account pages: a quick log box, filter
 * chips, and every touchpoint, call, meeting, email and WhatsApp chat in date
 * order. Replaces the separate Touchpoints, Meeting notes, Meetings, WhatsApp,
 * Emails and Activity cards.
 */

const PAGE = 25

const LOG_TYPES: { type: TouchpointType; label: string; placeholder: string }[] = [
  { type: 'note', label: 'Note', placeholder: 'What do you want to remember?' },
  { type: 'call', label: 'Call', placeholder: 'How did the call go? First line is the headline.' },
  { type: 'meeting', label: 'Meeting', placeholder: 'What was agreed? First line is the headline.' },
  { type: 'email', label: 'Email', placeholder: 'What was sent or received?' },
  { type: 'message', label: 'Message', placeholder: 'What was said?' },
]

const TOUCHPOINT_LABEL: Record<TouchpointType, string> = {
  call: 'Call', email: 'Email', message: 'Message', meeting: 'Meeting', note: 'Note',
}

// One colour pair per group, from the status tokens. Shared with the chips.
const GROUP_TONE: Record<FeedGroup, string> = {
  notes: 'bg-[var(--grey-dim)] text-[var(--grey-strong)]',
  calls: 'bg-[var(--green-dim)] text-[var(--green-strong)]',
  meetings: 'bg-[var(--accent-dim)] text-[var(--accent-strong)]',
  emails: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]',
  messages: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
}

function GroupIcon({ group }: { group: FeedGroup }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
      {group === 'notes' ? (
        <><path {...p} d="M5 3.5h7l3 3v10H5z" /><path {...p} d="M8 9.5h5M8 12.5h4" /></>
      ) : group === 'calls' ? (
        <path {...p} d="M6.5 3.5l2 3-1.5 1.5a8 8 0 0 0 5 5l1.5-1.5 3 2-1 2.5c-6 .5-11.5-5-11-11z" />
      ) : group === 'meetings' ? (
        <><rect {...p} x="3" y="5.5" width="10" height="9" rx="2" /><path {...p} d="M13 9l4-2.5v7L13 11" /></>
      ) : group === 'emails' ? (
        <><rect {...p} x="3" y="5" width="14" height="10" rx="2" /><path {...p} d="M3.5 6l6.5 5 6.5-5" /></>
      ) : (
        <path {...p} d="M4 15.5l1-3a6 6 0 1 1 2.5 2.3z" />
      )}
    </svg>
  )
}

export default function ActivityFeed({
  items,
  contactId = null,
  accountId = null,
  emailLabel = 'Email',
  followUpTitle,
  whatsAppSync = false,
  mail,
}: {
  items: FeedItem[]
  contactId?: string | null
  accountId?: string | null
  /** Shown on the empty state, e.g. the contact's first name. */
  emailLabel?: string
  /** When set, logging something offers a one-tap follow-up reminder with this title. */
  followUpTitle?: string
  /** Sync now also catches up WhatsApp for this contact or account (owner with the bridge connected). */
  whatsAppSync?: boolean
  /** Lets an email open over this page (reply, forward) instead of going to Mail. */
  mail?: {
    selfEmails: string[]
    signature: string
    contacts: Array<{ id: string; name: string; email: string | null; account_id: string | null }>
    accounts: Array<{ id: string; name: string }>
  }
}) {
  const router = useRouter()
  const [added, setAdded] = useState<FeedItem[]>([])
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState<FeedGroup | 'all'>('all')
  const [limit, setLimit] = useState(PAGE)
  const [menuOpen, setMenuOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [askFollowUp, setAskFollowUp] = useState(false)
  const [openEmail, setOpenEmail] = useState<{ id: string; subject: string; unread: boolean } | null>(null)
  const [openMeeting, setOpenMeeting] = useState<Extract<FeedItem, { kind: 'meeting' }>['data'] | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  // A WhatsApp message in one of this record's chats (or a new chat filed to it)
  // refreshes the feed, so the chat moves to the top and its count updates. Open
  // chats pull their own new messages (ConversationPanel).
  const chatIds = useMemo(() => new Set(items.filter((i) => i.kind === 'whatsapp').map((i) => i.data.id)), [items])
  useLiveWhatsApp(
    (change) => {
      if (!change) return
      const mine =
        (change.conversation_id && chatIds.has(change.conversation_id)) ||
        (!!contactId && change.contact_id === contactId) ||
        (!!accountId && change.account_id === accountId)
      if (mine) router.refresh()
    },
    { enabled: whatsAppSync || chatIds.size > 0, pollMs: 0, livePollMs: 0 },
  )

  // Rows logged here show at once; when the refreshed server list holds the
  // same id, the server copy wins.
  const all = useMemo(() => {
    const ids = new Set(items.map((i) => i.id))
    return [...added.filter((a) => !ids.has(a.id)), ...items]
      .filter((i) => !removed.has(i.id))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  }, [items, added, removed])
  const counts = useMemo(() => countByGroup(all), [all])
  const shown = useMemo(() => (filter === 'all' ? all : all.filter((i) => i.group === filter)), [all, filter])
  const page = shown.slice(0, limit)

  const buckets = useMemo(() => {
    const out: { label: string; items: FeedItem[] }[] = []
    const now = new Date()
    for (const item of page) {
      const label = bucketLabel(item.at, now)
      const last = out[out.length - 1]
      if (last && last.label === label) last.items.push(item)
      else out.push({ label, items: [item] })
    }
    return out
  }, [page])

  async function deleteTouchpoint(item: FeedItem) {
    if (item.kind !== 'touchpoint') return
    setRemoved((r) => new Set(r).add(item.id))
    const res = await fetch(`/api/touchpoints/${item.data.id}`, { method: 'DELETE' })
    if (!res.ok) {
      setRemoved((r) => { const n = new Set(r); n.delete(item.id); return n })
      return
    }
    router.refresh()
  }

  return (
    <section className="os-card overflow-visible">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <h2 className="text-base font-semibold text-[color:var(--text)]">Activity</h2>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="More activity options"
            onClick={() => setMenuOpen((v) => !v)}
          >
            ⋯
          </button>
          {menuOpen ? (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-card border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-lg)]">
              <button
                type="button"
                role="menuitem"
                className="block w-full rounded-control px-3 py-2 text-left text-sm text-[color:var(--text)] hover:bg-[var(--surface-2)]"
                onClick={() => { setMenuOpen(false); setImportOpen(true) }}
              >
                Import WhatsApp chat
              </button>
              <div className="px-1.5 py-1"><SyncMailButton whatsApp={whatsAppSync ? (contactId ? { contactId } : accountId ? { accountId } : null) : null} /></div>
            </div>
          ) : null}
        </div>
      </header>

      <div className="px-4 pt-3 sm:px-5">
        <QuickLog
          contactId={contactId}
          accountId={accountId}
          onLogged={(tp) => {
            setAdded((a) => [{ kind: 'touchpoint', id: `tp-${tp.id}`, at: tp.occurred_at, group: tp.type === 'call' ? 'calls' : tp.type === 'meeting' ? 'meetings' : tp.type === 'email' ? 'emails' : tp.type === 'message' ? 'messages' : 'notes', data: tp }, ...a])
            setFilter('all')
            if (followUpTitle && tp.type !== 'note') setAskFollowUp(true)
            router.refresh()
          }}
        />
        {askFollowUp && followUpTitle ? (
          <div className="mt-2">
            <FollowUpPrompt contactId={contactId} accountId={accountId} defaultTitle={followUpTitle} onDone={() => setAskFollowUp(false)} />
          </div>
        ) : null}
      </div>

      {all.length ? (
        <div className="-mx-px mt-3 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:px-5" role="tablist" aria-label="Filter activity">
          <Chip active={filter === 'all'} onClick={() => { setFilter('all'); setLimit(PAGE) }} label="All" count={all.length} />
          {(Object.keys(FEED_GROUP_LABELS) as FeedGroup[]).filter((g) => counts[g] > 0).map((g) => (
            <Chip key={g} active={filter === g} onClick={() => { setFilter(g); setLimit(PAGE) }} label={FEED_GROUP_LABELS[g]} count={counts[g]} />
          ))}
        </div>
      ) : null}

      <div className="px-4 pb-4 pt-2 sm:px-5 sm:pb-5">
        {all.length === 0 ? (
          <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-8 text-center text-sm text-[color:var(--text-3)]">
            Nothing logged yet. Calls, meetings, {emailLabel === 'Email' ? 'emails' : `emails with ${emailLabel}`} and notes all land here.
          </div>
        ) : (
          buckets.map((b) => (
            <div key={b.label} className="mt-3 first:mt-1">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.09em] text-[color:var(--text-3)]">{b.label}</p>
              <ol className="m-0 list-none p-0">
                {b.items.map((item, idx) => (
                  <FeedRow
                    key={item.id}
                    item={item}
                    last={idx === b.items.length - 1}
                    onDelete={() => void deleteTouchpoint(item)}
                    onOpenEmail={item.kind === 'email' ? () => setOpenEmail({ id: item.data.gmail_thread_id, subject: item.data.subject, unread: item.data.is_unread }) : undefined}
                    onOpenMeeting={item.kind === 'meeting' ? () => setOpenMeeting(item.data) : undefined}
                  />
                ))}
              </ol>
            </div>
          ))
        )}
        {shown.length > limit ? (
          <button type="button" className="btn btn-ghost btn-sm mt-3 w-full" onClick={() => setLimit((l) => l + PAGE)}>
            Show older ({shown.length - limit})
          </button>
        ) : null}
      </div>

      {importOpen ? (
        <WhatsAppImportModal
          defaultAccountId={accountId}
          defaultEngagementId={null}
          defaultContactId={contactId}
          onClose={() => setImportOpen(false)}
          onImported={() => router.refresh()}
        />
      ) : null}
      {openMeeting ? (
        <MeetingPanel meeting={openMeeting} onClose={() => setOpenMeeting(null)} onChanged={() => router.refresh()} />
      ) : null}
      {openEmail ? (
        <ThreadPanel
          threadId={openEmail.id}
          subject={openEmail.subject}
          unread={openEmail.unread}
          contactId={contactId}
          accountId={accountId}
          contacts={mail?.contacts}
          accounts={mail?.accounts}
          selfEmails={mail?.selfEmails}
          signature={mail?.signature}
          onClose={() => setOpenEmail(null)}
          onChanged={() => router.refresh()}
        />
      ) : null}
    </section>
  )
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-pill border px-3 py-1 text-xs font-semibold transition ${
        active
          ? 'border-[var(--navy)] bg-[var(--navy)] text-white'
          : 'border-[var(--border)] bg-[var(--bg)] text-[color:var(--text-2)] hover:border-[var(--border-light)]'
      }`}
    >
      {label}
      <span className={active ? 'text-white/70' : 'text-[color:var(--text-3)]'}>{count}</span>
    </button>
  )
}

function QuickLog({
  contactId,
  accountId,
  onLogged,
}: {
  contactId: string | null
  accountId: string | null
  onLogged: (tp: Touchpoint) => void
}) {
  const [open, setOpen] = useState(false)
  const [type, setType] = useState<TouchpointType>('note')
  const [text, setText] = useState('')
  const [when, setWhen] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boxRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { if (open) boxRef.current?.focus() }, [open])

  function reset() {
    setText('')
    setWhen('')
    setType('note')
    setError(null)
    setOpen(false)
  }

  async function save() {
    if (!text.trim()) return
    const { subject, body } = splitEntry(text)
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/touchpoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_id: accountId,
          contact_id: contactId,
          type,
          subject,
          body,
          occurred_at: when ? new Date(when).toISOString() : new Date().toISOString(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save')
      onLogged(data.touchpoint as Touchpoint)
      reset()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-control border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-left text-sm text-[color:var(--text-3)] transition hover:border-[var(--border-light)]"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-dim)] text-[color:var(--accent-strong)]">+</span>
        Log a note, call or meeting
      </button>
    )
  }

  const current = LOG_TYPES.find((t) => t.type === type) ?? LOG_TYPES[0]
  return (
    <div className="rounded-control border border-[var(--accent)] bg-[var(--bg)] p-3 shadow-[0_0_0_3px_var(--accent-glow)]">
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="What are you logging?">
        {LOG_TYPES.map((t) => (
          <button
            key={t.type}
            type="button"
            role="radio"
            aria-checked={type === t.type}
            onClick={() => setType(t.type)}
            className={`rounded-pill px-2.5 py-1 text-xs font-semibold transition ${
              type === t.type ? 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' : 'text-[color:var(--text-3)] hover:text-[color:var(--text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <textarea
        ref={boxRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save() }
          if (e.key === 'Escape') reset()
        }}
        rows={3}
        placeholder={current.placeholder}
        className="mt-2 w-full resize-y border-0 bg-transparent p-1 text-sm text-[color:var(--text)] outline-none placeholder:text-[color:var(--text-3)]"
      />
      {error ? <p className="text-xs text-[color:var(--red-strong)]">{error}</p> : null}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-[color:var(--text-3)]">
          When
          <input
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            className="os-input px-2 py-1 text-xs"
            aria-label="When it happened (leave blank for now)"
          />
          {when ? null : <span>now</span>}
        </label>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={saving || !text.trim()} onClick={() => void save()}>
            {saving ? 'Saving…' : `Log ${current.label.toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function FeedRow({
  item,
  last,
  onDelete,
  onOpenEmail,
  onOpenMeeting,
}: {
  item: FeedItem
  last: boolean
  onDelete: () => void
  onOpenEmail?: () => void
  onOpenMeeting?: () => void
}) {
  const [open, setOpen] = useState(false)
  const v = describe(item)
  const expandable = Boolean(v.detail) || item.kind === 'touchpoint'

  const head = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold text-[color:var(--text)] [overflow-wrap:anywhere]">{v.title}</p>
        <span className="shrink-0 whitespace-nowrap pt-0.5 text-xs text-[color:var(--text-3)]">{itemTime(item.at)}</span>
      </div>
      {v.meta.length ? (
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[color:var(--text-3)]">
          {v.meta.map((m, i) => (
            <span key={i} className="inline-flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true">·</span> : null}
              {m}
            </span>
          ))}
        </p>
      ) : null}
      {v.snippet && !open ? (
        <p className="mt-1 line-clamp-2 text-sm text-[color:var(--text-2)]">{v.snippet}</p>
      ) : null}
    </>
  )

  return (
    <li className="relative flex gap-3 pb-3">
      {!last ? <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-9 w-px bg-[var(--border)]" /> : null}
      <span className={`relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${GROUP_TONE[item.group]}`}>
        <GroupIcon group={item.group} />
      </span>
      <div className="min-w-0 flex-1 rounded-control px-2 py-1.5 transition hover:bg-[var(--surface)] -mx-2 -my-1">
        {onOpenEmail || onOpenMeeting ? (
          <button type="button" className="block w-full text-left" aria-haspopup="dialog" onClick={onOpenEmail ?? onOpenMeeting}>{head}</button>
        ) : v.href ? (
          <Link href={v.href} className="block text-inherit no-underline">{head}</Link>
        ) : expandable ? (
          <button type="button" className="block w-full text-left" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{head}</button>
        ) : (
          head
        )}
        {open ? (
          <div className="mt-2 space-y-3">
            {v.detail}
            {item.kind === 'touchpoint' ? (
              <button type="button" className="text-xs font-semibold text-[color:var(--red-strong)] hover:underline" onClick={onDelete}>
                Delete this entry
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  )
}

function Badge({ tone, children }: { tone: 'amber' | 'red' | 'accent' | 'grey'; children: ReactNode }) {
  const cls = {
    amber: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]',
    red: 'bg-[var(--red-dim)] text-[var(--red-strong)]',
    accent: 'bg-[var(--accent-dim)] text-[var(--accent-strong)]',
    grey: 'bg-[var(--grey-dim)] text-[var(--grey-strong)]',
  }[tone]
  return <span className={`rounded-pill px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>
}

function describe(item: FeedItem): { title: string; meta: ReactNode[]; snippet?: string; detail?: ReactNode; href?: string } {
  switch (item.kind) {
    case 'touchpoint': {
      const t = item.data
      const meta: ReactNode[] = [TOUCHPOINT_LABEL[t.type]]
      if (t.link === 'account') meta.push('via account')
      if (t.event_id) meta.push('from calendar')
      return {
        title: t.subject,
        meta,
        snippet: t.body ?? undefined,
        detail: t.body ? <p className="whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{t.body}</p> : null,
      }
    }
    case 'activity': {
      const a = item.data
      const meta: ReactNode[] = [a.type]
      if (a.next_action) meta.push(<Badge key="n" tone="accent">Next: {a.next_action}{a.next_action_date ? ` by ${new Date(a.next_action_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</Badge>)
      return {
        title: a.subject || a.type,
        meta,
        snippet: a.notes ?? undefined,
        detail: a.notes ? <p className="whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{a.notes}</p> : null,
      }
    }
    case 'meeting': {
      const m = item.data
      const meta: ReactNode[] = [MEETING_SOURCE_LABELS[m.source] ?? m.source]
      if (m.link === 'account') meta.push('via account')
      const d = fmtDuration(m.duration_seconds)
      if (d) meta.push(d)
      if (m.attendees.length) meta.push(`${m.attendees.length} attendee${m.attendees.length === 1 ? '' : 's'}`)
      if (m.openActions > 0) meta.push(<Badge key="a" tone="amber">{m.openActions} action{m.openActions === 1 ? '' : 's'} to triage</Badge>)
      const snippet = mdSnippet(m.summary_md) || (m.source === 'google_meet' ? (m.artifacts_final ? 'No Gemini notes from Google for this call.' : 'Waiting on Gemini notes from Google.') : undefined)
      return { title: m.title || 'Untitled meeting', meta, snippet }
    }
    case 'meet_note': {
      const n = item.data
      const s = n.summary
      const meta: ReactNode[] = ['Google Meet notes']
      if (n.match_confidence !== 'high') meta.push(<Badge key="c" tone={n.match_confidence === 'medium' ? 'amber' : 'red'}>{n.match_confidence === 'medium' ? 'Check match' : 'Unsure match'}</Badge>)
      return {
        title: 'Meeting notes',
        meta,
        snippet: s?.summary || undefined,
        detail: (
          <div className="space-y-3 text-sm text-[color:var(--text-2)]">
            {s?.summary ? <p className="whitespace-pre-wrap">{s.summary}</p> : <p>No AI summary was available for this meeting.</p>}
            {s?.decisions.length ? (
              <div><p className="os-label">Decisions</p><ul className="mt-1 list-disc space-y-1 pl-5">{s.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
            ) : null}
            {s?.nextSteps.length ? (
              <div><p className="os-label">Next steps</p><ul className="mt-1 list-disc space-y-1 pl-5">{s.nextSteps.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
            ) : null}
            {n.transcript ? (
              <details>
                <summary className="cursor-pointer text-[color:var(--text-2)] hover:text-[color:var(--text)]">Transcript</summary>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-card border border-[var(--border)] bg-[var(--surface)] p-3 font-sans text-xs">{n.transcript}</pre>
              </details>
            ) : null}
            {n.needs_review ? <MeetingNoteRematch noteId={n.id} /> : null}
          </div>
        ),
      }
    }
    case 'email': {
      const e = item.data
      const meta: ReactNode[] = [e.has_outbound && e.message_count > 1 ? `${e.from_name} and you` : e.from_name]
      if (e.message_count > 1) meta.push(`${e.message_count} messages`)
      if (e.is_unread) meta.push(<Badge key="u" tone="accent">Unread</Badge>)
      return { title: e.subject || '(no subject)', meta, snippet: e.snippet, href: `/inbox?thread=${encodeURIComponent(e.gmail_thread_id)}` }
    }
    case 'whatsapp': {
      const w = item.data
      const latest = w.messages[0]
      const meta: ReactNode[] = [w.channel === 'linkedin' ? 'LinkedIn' : 'WhatsApp', `${w.message_count} message${w.message_count === 1 ? '' : 's'}`]
      if (w.is_group) meta.push(`Group of ${w.participants.length}`)
      const who = latest?.display_name ? `${latest.display_name}: ` : ''
      return {
        title: w.title,
        meta,
        snippet: latest?.body ? `${who}${latest.body}` : undefined,
        detail: <WhatsAppInline conversation={w} />,
      }
    }
  }
}

function WhatsAppInline({ conversation }: { conversation: Extract<FeedItem, { kind: 'whatsapp' }>['data'] }) {
  const router = useRouter()
  return <ConversationPanel conversation={conversation} defaultExpanded onChanged={() => router.refresh()} />
}
