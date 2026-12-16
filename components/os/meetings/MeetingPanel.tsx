'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import Modal from '@/components/ui/Modal'
import MeetingSummary from '../MeetingSummary'
import MeetCard from './MeetCard'
import MeetingActionsPanel from './MeetingActionsPanel'
import { getMeetingPanel, type MeetingPanelData } from '@/app/(os)/crm/meetings/actions'
import { MEETING_SOURCE_LABELS, fmtDuration, fmtMeetingDate } from '@/lib/meetings/view'
import type { MeetingWithRelations } from '@/lib/db/meetings'

/**
 * Reads a meeting over the page that opened it (contact and account activity
 * feeds), the same way emails open in ThreadPanel: a slide-over on desktop,
 * full screen on a phone. Notes first, then actions, the Meet links, your own
 * notes and the transcript. "Open full page" is there for filing and links.
 *
 * The feed already holds the summary, so it shows at once; actions, raw notes
 * and the transcript load behind it.
 */
export default function MeetingPanel({
  meeting: initial,
  onClose,
  onChanged,
}: {
  meeting: MeetingWithRelations
  onClose: () => void
  /** Something changed (tasks created, Gemini notes arrived): the page should refresh its feed. */
  onChanged?: () => void
}) {
  const [data, setData] = useState<MeetingPanelData | null>(null)
  const [error, setError] = useState('')
  const changedRef = useRef(false)
  const transcriptRef = useRef<HTMLDetailsElement>(null)

  const id = initial.id
  useEffect(() => {
    let live = true
    getMeetingPanel(id)
      .then((res) => {
        if (!live) return
        if (res.data) setData(res.data)
        else setError(res.error || 'Could not open this meeting')
      })
      .catch(() => { if (live) setError('Could not open this meeting') })
    return () => { live = false }
  }, [id])

  function changed() {
    changedRef.current = true
    void getMeetingPanel(id).then((res) => { if (res.data) setData(res.data) }).catch(() => {})
  }

  function close() {
    if (changedRef.current) onChanged?.()
    onClose()
  }

  const m = data?.meeting ?? initial
  const isMeet = m.source === 'google_meet'
  const duration = fmtDuration(m.duration_seconds)
  const sub = [fmtMeetingDate(m.meeting_date ?? m.created_at, 'full'), duration, MEETING_SOURCE_LABELS[m.source] ?? m.source]
    .filter(Boolean)
    .join(' · ')
  const filedOn = m.project?.name ?? m.engagement?.name ?? null
  const hasNotes = !!m.summary_md?.trim()
  const showActions = !!data && (data.actions.length > 0 || m.source === 'trailhead_notes' || (isMeet && hasNotes))

  return (
    <Modal
      open
      onClose={close}
      title={m.title || 'Untitled meeting'}
      placement="right"
      closeLabel="Close meeting"
      panelClassName="flex h-[100dvh] w-full flex-col border-l border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)] sm:w-[min(760px,94vw)]"
    >
      <header className="flex items-start gap-2 border-b border-[var(--border)] px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] sm:px-6 sm:pt-4">
        <button type="button" className="btn btn-ghost btn-sm -ml-2 shrink-0" onClick={close} aria-label="Close meeting">
          <span aria-hidden="true" className="sm:hidden">‹ Back</span>
          <span aria-hidden="true" className="hidden sm:inline">✕</span>
        </button>
        <div className="min-w-0 flex-1 pt-1">
          <h2 className="text-lg font-semibold leading-snug text-[color:var(--text)] [overflow-wrap:anywhere]">{m.title || 'Untitled meeting'}</h2>
          <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{sub}</p>
        </div>
      </header>

      <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[var(--border)] px-4 py-2 sm:px-6">
        {m.transcript_doc_url ? (
          <a href={m.transcript_doc_url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm no-underline">Transcript ↗</a>
        ) : data?.meeting.transcript ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const el = transcriptRef.current
              if (!el) return
              el.open = true
              el.scrollIntoView({ block: 'start', behavior: 'smooth' })
            }}
          >
            Transcript
          </button>
        ) : null}
        {m.recording_url ? (
          <a href={m.recording_url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm no-underline">Recording ↗</a>
        ) : null}
        {filedOn ? <span className="px-2 text-xs text-[color:var(--text-3)]">Filed on {filedOn}</span> : null}
        <Link href={`/crm/meetings/${m.id}`} className="btn btn-ghost btn-sm ml-auto no-underline">Open full page</Link>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[max(24px,env(safe-area-inset-bottom))] sm:px-6">
        {error ? <p className="mb-4 rounded-control bg-[var(--red-dim)] px-3 py-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

        {m.attendees.length > 0 ? (
          <div className="mb-5 flex flex-wrap gap-1.5">
            {m.attendees.map((a, i) => {
              const linked = data?.contactsByEmail[a.email.trim().toLowerCase()]
              const label = a.name || a.email
              return linked ? (
                <Link
                  key={`${a.email}-${i}`}
                  href={`/crm/contacts/${linked.id}`}
                  className="rounded-pill border border-[var(--accent)] bg-[var(--accent-dim)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-strong)] no-underline"
                >
                  {label}
                </Link>
              ) : (
                <span key={`${a.email}-${i}`} className="rounded-pill border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5 text-xs text-[var(--text-2)]">
                  {label}
                </span>
              )
            })}
          </div>
        ) : null}

        <section>
          <h3 className="os-label">{isMeet ? 'Gemini notes' : 'Notes'}</h3>
          <div className="mt-2">
            {hasNotes ? (
              <MeetingSummary markdown={m.summary_md} />
            ) : (
              <p className="text-sm text-[var(--text-2)]">
                {isMeet
                  ? m.artifacts_final
                    ? 'Google made no Gemini notes for this call.'
                    : 'No Gemini notes yet. They appear here once Google makes them.'
                  : m.source === 'trailhead_call'
                    ? 'No notes were made for this call.'
                    : 'No summary was generated for this meeting.'}
              </p>
            )}
          </div>
        </section>

        {showActions && data ? (
          <section className="mt-6 border-t border-[var(--border)] pt-5">
            <MeetingActionsPanel
              bare
              meetingId={m.id}
              actions={data.actions}
              people={data.people}
              filedOn={filedOn}
              onChanged={changed}
            />
          </section>
        ) : null}

        {m.meet_link ? (
          <section className="mt-6 border-t border-[var(--border)] pt-5">
            <MeetCard
              bare
              meetingId={m.id}
              meetLink={m.meet_link}
              eventLink={data?.calendarLink ?? null}
              recordingUrl={m.recording_url}
              notesDocUrl={m.notes_doc_url}
              transcriptDocUrl={m.transcript_doc_url}
              checkedAt={m.artifacts_checked_at}
              final={m.artifacts_final}
              onChanged={changed}
            />
          </section>
        ) : null}

        {data?.meeting.raw_notes_md ? (
          <details className="mt-6 border-t border-[var(--border)] pt-5">
            <summary className="os-label cursor-pointer">Your notes from the call</summary>
            <div className="mt-2">
              <MeetingSummary markdown={data.meeting.raw_notes_md} />
            </div>
          </details>
        ) : null}

        {data?.meeting.transcript ? (
          <details ref={transcriptRef} className="mt-6 border-t border-[var(--border)] pt-5">
            <summary className="os-label cursor-pointer">Transcript</summary>
            <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--text-2)]">{data.meeting.transcript}</pre>
          </details>
        ) : null}

        {!data && !error ? <p className="mt-6 text-xs text-[color:var(--text-3)]">Loading actions and transcript…</p> : null}
      </div>
    </Modal>
  )
}
