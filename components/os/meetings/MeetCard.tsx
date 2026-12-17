'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { checkMeetArtifacts } from '@/app/(os)/crm/actions'

/**
 * The Google Meet side of a meeting: links to the call's calendar event,
 * recording, Gemini notes and transcript, and where Google is up to.
 */
export default function MeetCard({
  meetingId,
  meetLink,
  eventLink,
  recordingUrl,
  notesDocUrl,
  transcriptDocUrl,
  checkedAt,
  final,
  canCheck = true,
  onChanged,
  bare = false,
}: {
  meetingId: string
  meetLink: string | null
  eventLink: string | null
  recordingUrl: string | null
  notesDocUrl: string | null
  transcriptDocUrl: string | null
  checkedAt: string | null
  final: boolean
  canCheck?: boolean
  /** Called when Google returned something new, for hosts that hold their own copy. */
  onChanged?: () => void
  /** Drop the card frame when sitting inside another panel. */
  bare?: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState('')

  const links = [
    { href: recordingUrl, label: 'Recording' },
    { href: notesDocUrl, label: 'Gemini notes' },
    { href: transcriptDocUrl, label: 'Transcript' },
    { href: eventLink, label: 'Calendar event' },
  ].filter((l): l is { href: string; label: string } => !!l.href)

  const nothing = !recordingUrl && !notesDocUrl && !transcriptDocUrl
  const checked = checkedAt
    ? new Date(checkedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' })
    : null

  let status: string
  if (!final && nothing) {
    status = checked
      ? `Waiting on Google for the recording, transcript and Gemini notes. Checked every 15 minutes, last at ${checked}.`
      : 'Waiting on Google for the recording, transcript and Gemini notes. Checked every 15 minutes for three days.'
  } else if (final && nothing) {
    status = 'Google made no recording, transcript or Gemini notes for this call. Turn on "Take notes for me" in Meet and they land here.'
  } else if (!final) {
    status = 'Still checking Google for anything not here yet.'
  } else {
    status = ''
  }

  function check() {
    setMessage('')
    startTransition(async () => {
      const res = await checkMeetArtifacts(meetingId)
      if (res.error) setMessage(res.error)
      else {
        setMessage(res.found ? 'Gemini notes updated.' : 'Nothing new from Google yet.')
        if (res.found) onChanged?.()
        router.refresh()
      }
    })
  }

  return (
    <div className={bare ? '' : 'os-card p-6'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="os-label">Google Meet</h2>
          {meetLink ? (
            <p className="mt-1 truncate text-xs text-[var(--text-3)]">{meetLink.replace(/^https?:\/\//, '')}</p>
          ) : null}
        </div>
        {canCheck ? (
          <div className="flex items-center gap-3">
            {message ? <span className="text-xs text-[var(--text-2)]">{message}</span> : null}
            <button type="button" onClick={check} disabled={pending} className="btn btn-ghost">
              {pending ? 'Checking…' : 'Check Google now'}
            </button>
          </div>
        ) : null}
      </div>

      {links.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {links.map((l) => (
            <a
              key={l.label}
              href={l.href}
              target="_blank"
              rel="noreferrer"
              className="rounded-chip border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent-strong)]"
            >
              {l.label} ↗
            </a>
          ))}
        </div>
      ) : null}

      {status ? <p className="mt-3 text-sm text-[var(--text-2)]">{status}</p> : null}
    </div>
  )
}
