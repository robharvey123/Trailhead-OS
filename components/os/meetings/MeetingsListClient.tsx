'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { MEETING_SOURCE_LABELS, fmtDuration, fmtMeetingDate, meetingNeedsFiling, type MeetingSourceKind } from '@/lib/meetings/view'

export type MeetingListRow = {
  id: string
  title: string
  meeting_date: string | null
  duration_seconds: number | null
  source: MeetingSourceKind
  attendees: number
  accounts: { id: string; name: string }[]
  engagement: string | null
  project: string | null
  area: string | null
  openActions: number
  filed_at: string | null
  engagement_id: string | null
  project_id: string | null
  product_slug: string | null
  /** Happened on Google Meet (including Trailhead Notes recordings of a Meet call). */
  hasMeet: boolean
  hasRecording: boolean
  hasGeminiNotes: boolean
}

type Tab = 'review' | 'all' | MeetingSourceKind

export default function MeetingsListClient({
  meetings,
  hrefBase = '/crm/meetings',
  showReview = true,
}: {
  meetings: MeetingListRow[]
  hrefBase?: string
  /** Seats read only, so they get no Needs filing tab. */
  showReview?: boolean
}) {
  const needs = useMemo(() => meetings.filter((m) => meetingNeedsFiling(m)), [meetings])
  // Trailhead Notes records every meeting now, so the list opens there.
  const [tab, setTab] = useState<Tab>(meetings.some((m) => m.source === 'trailhead_notes') ? 'trailhead_notes' : 'all')
  const [query, setQuery] = useState('')

  const rows = useMemo(() => {
    const base =
      tab === 'review'
        ? needs
        : tab === 'all'
          ? meetings
          : tab === 'google_meet'
            ? meetings.filter((m) => m.source === 'google_meet' || m.hasMeet)
            : meetings.filter((m) => m.source === tab)
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter((m) =>
      [m.title, m.engagement, m.project, m.area, ...m.accounts.map((a) => a.name)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    )
  }, [tab, needs, meetings, query])

  const counts: Record<Tab, number> = {
    review: needs.length,
    all: meetings.length,
    trailhead_notes: meetings.filter((m) => m.source === 'trailhead_notes').length,
    granola: meetings.filter((m) => m.source === 'granola').length,
    google_meet: meetings.filter((m) => m.source === 'google_meet' || m.hasMeet).length,
    trailhead_call: meetings.filter((m) => m.source === 'trailhead_call').length,
  }
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'trailhead_notes', label: 'Trailhead Notes' },
    ...(showReview ? [{ value: 'review' as Tab, label: 'Needs filing' }] : []),
    { value: 'all', label: 'All' },
    { value: 'trailhead_call', label: 'Trailhead calls' },
    { value: 'google_meet', label: 'Google Meet' },
    { value: 'granola', label: MEETING_SOURCE_LABELS.granola },
  ]

  return (
    <div className="os-card overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border)] px-4 pt-2">
        <nav className="flex gap-1 overflow-x-auto" aria-label="Meeting filters">
          {tabs
            .filter((t) => t.value === 'review' || t.value === 'all' || counts[t.value] > 0)
            .map((t) => {
              const active = tab === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[var(--text)] text-[var(--text)]' : 'border-transparent text-[var(--text-3)] hover:text-[var(--text)]'
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-pill px-2 py-0.5 text-[11px] tabular-nums ${
                      t.value === 'review' && counts.review > 0
                        ? 'bg-[var(--amber-dim)] text-[var(--amber-strong)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-2)]'
                    }`}
                  >
                    {counts[t.value]}
                  </span>
                </button>
              )
            })}
        </nav>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search title, account, engagement…"
          aria-label="Search meetings"
          className="os-input mb-2 w-full px-3 py-2 text-sm sm:w-72"
        />
      </div>

      {rows.length === 0 ? (
        <div className="px-6 py-16 text-center text-sm text-[var(--text-2)]">
          {tab === 'review' ? 'Everything is filed. Nice.' : 'No meetings match.'}
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {rows.map((m) => {
            const duration = fmtDuration(m.duration_seconds)
            const where = [m.engagement, m.project].filter(Boolean)
            const unfiled = !m.filed_at && where.length === 0 && m.accounts.length === 0 && !m.area
            return (
              <li key={m.id}>
                <Link href={`${hrefBase}/${m.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 transition hover:bg-[var(--surface-2)]">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--text)]">{m.title || 'Untitled meeting'}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-3)]">
                      {fmtMeetingDate(m.meeting_date)}
                      {duration ? ` · ${duration}` : ''} · {MEETING_SOURCE_LABELS[m.source] ?? m.source}
                      {m.attendees > 0 ? ` · ${m.attendees} attendee${m.attendees === 1 ? '' : 's'}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {m.accounts.slice(0, 2).map((a) => (
                      <span key={a.id} className="tag-chip">{a.name}</span>
                    ))}
                    {m.accounts.length > 2 ? <span className="tag-chip">+{m.accounts.length - 2}</span> : null}
                    {where.map((w) => (
                      <span key={w} className="tag-chip accent">{w}</span>
                    ))}
                    {m.area ? <span className="tag-chip green">{m.area}</span> : null}
                    {m.hasGeminiNotes ? <span className="tag-chip">Gemini notes</span> : null}
                    {m.hasRecording ? <span className="tag-chip">Recording</span> : null}
                    {unfiled ? <span className="tag-chip amber">Not filed</span> : null}
                    {m.openActions > 0 ? (
                      <span className="tag-chip amber">
                        {m.openActions} action{m.openActions === 1 ? '' : 's'}
                      </span>
                    ) : null}
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
