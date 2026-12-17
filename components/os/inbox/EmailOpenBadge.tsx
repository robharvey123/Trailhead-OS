'use client'

import { useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { EmailLog, EmailOpenStatus } from '@/lib/types'
import { openStatusLabel, OPEN_SOURCE_LABELS, type OpenSource } from '@/lib/email/open-status'

type OpenRow = { opened_at: string; source: OpenSource; maybe_automatic: boolean }

function when(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * "Opened 3 times, last 14:02" under a sent message, for emails sent with
 * open tracking. Click for the list of opens and which mail app loaded it.
 */
export default function EmailOpenBadge({ message }: { message: EmailLog }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<OpenRow[] | null>(null)
  const [error, setError] = useState('')
  const info = openStatusLabel(message)
  if (!info) return null

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && rows === null && message.open_count) {
      try {
        const { opens } = await apiFetch<{ opens: OpenRow[] }>(`/api/inbox/opens/${message.id}`)
        setRows(opens)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load opens')
      }
    }
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        className={`tag-chip ${info.tone}`}
        onClick={toggle}
        aria-expanded={open}
        title={info.hint}
      >
        {info.status === 'unopened' ? '○' : '◉'} {info.label}
      </button>
      {open ? (
        <div className="mt-1.5 rounded-control border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--text-2)]">
          <p className="mb-1">{info.hint}</p>
          {error ? <p className="text-[var(--red-strong)]">{error}</p> : null}
          {rows && rows.length ? (
            <ul className="space-y-0.5">
              {rows.map((r) => (
                <li key={r.opened_at}>
                  {when(r.opened_at)} · {OPEN_SOURCE_LABELS[r.source] ?? 'Mail app'}
                  {r.maybe_automatic ? ' (may be automatic)' : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Small eye in the Mail list: green when the last tracked email we sent was opened. */
export function ThreadOpenMark({ status, lastOpenedAt }: { status?: EmailOpenStatus | null; lastOpenedAt?: string | null }) {
  if (!status || status === 'unopened') return null
  const label = status === 'opened'
    ? `Opened${lastOpenedAt ? `, last ${when(lastOpenedAt)}` : ''}`
    : 'Maybe opened (Apple Mail may have loaded it automatically)'
  return (
    <span
      className={`inline-flex shrink-0 items-center ${status === 'opened' ? 'text-[var(--green-strong)]' : 'text-[var(--amber-strong)]'}`}
      title={label}
      aria-label={label}
      role="img"
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </span>
  )
}
