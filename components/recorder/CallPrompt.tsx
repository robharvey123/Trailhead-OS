'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useOptionalCalls } from '@/components/os/calls/CallProvider'
import { canCaptureCallAudio } from '@/lib/recorder/capture'
import type { UpcomingCall } from '@/lib/recorder/upcoming'
import { useRecorder } from './RecorderProvider'

// When a call on the calendar is about to start and the OS is open, offer to
// take it here and record it. One click joins and records; the notes write
// themselves up and file in Meetings when the call ends.

const DISMISSED_KEY = 'trailhead-call-prompt-dismissed'
const POLL_MS = 60_000

function loadDismissed(): Set<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(DISMISSED_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

function saveDismissed(ids: Set<string>) {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids].slice(-50)))
  } catch {
    /* private mode */
  }
}

function startsIn(startAt: string, now: number) {
  const mins = Math.round((Date.parse(startAt) - now) / 60_000)
  if (mins > 0) return `starts in ${mins} min`
  if (mins === 0) return 'starting now'
  return `started ${-mins} min ago`
}

export default function CallPrompt() {
  const recorder = useRecorder()
  const calls = useOptionalCalls()
  const [upcoming, setUpcoming] = useState<UpcomingCall[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const [joined, setJoined] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const notified = useRef(new Set<string>())

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/recordings/upcoming', { cache: 'no-store' })
      if (!res.ok) return
      const body = (await res.json()) as { data: UpcomingCall[]; transcription: boolean }
      setUpcoming(body.transcription ? body.data : [])
      setNow(Date.now())
    } catch {
      /* offline: try again on the next tick */
    }
  }, [])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setDismissed(loadDismissed())
      void load()
    })
    const t = window.setInterval(() => void load(), POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  const live = recorder?.session
  const call = upcoming.find((c) => !dismissed.has(c.eventId) && c.eventId !== live?.eventId) ?? null

  // The OS tab is in the background: a system notification brings Rob back.
  useEffect(() => {
    if (!call || live || notified.current.has(call.eventId)) return
    if (document.visibilityState !== 'hidden') return
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    notified.current.add(call.eventId)
    const n = new Notification(`Call ${startsIn(call.startAt, Date.now())}: ${call.title}`, {
      body: 'Click to take it in Trailhead and record the notes.',
      tag: `call-${call.eventId}`,
    })
    n.onclick = () => {
      window.focus()
      n.close()
    }
  }, [call, live])

  if (!recorder || !call || live || !canCaptureCallAudio()) return null

  const dismiss = () => {
    const next = new Set(dismissed)
    next.add(call.eventId)
    saveDismissed(next)
    setDismissed(next)
  }

  const base = { title: call.title, calendarEventId: call.eventId, callRoomId: call.callRoomId }
  const btn = 'btn btn-sm'
  const primary = 'btn btn-primary btn-sm'

  async function joinDaily() {
    if (!call?.callRoomId || !recorder) return
    // Record first so the notes file against this calendar event, then join.
    // OS calls need no share picker: the audio comes from the call itself.
    await recorder.start({ ...base, mode: 'daily' })
    await calls?.join(call.callRoomId)
  }

  let actions: ReactNode
  if (call.kind === 'daily' && call.callRoomId && calls) {
    actions = (
      <button type="button" className={primary} disabled={recorder.busy} onClick={() => void joinDaily()}>
        Join and record
      </button>
    )
  } else if (call.joinUrl && call.kind === 'meet') {
    actions =
      joined === call.eventId ? (
        <button type="button" className={primary} disabled={recorder.busy} onClick={() => void recorder.start({ ...base, mode: 'tab' })}>
          Record the Meet tab
        </button>
      ) : (
        <a
          href={call.joinUrl}
          target="_blank"
          rel="noreferrer"
          className={primary}
          onClick={() => setJoined(call.eventId)}
        >
          Join on Meet
        </a>
      )
  } else if (call.joinUrl) {
    // Zoom and Teams usually open their own apps, so record the computer's sound.
    actions =
      joined === call.eventId ? (
        <button type="button" className={primary} disabled={recorder.busy} onClick={() => void recorder.start({ ...base, mode: 'system' })}>
          Record the call
        </button>
      ) : (
        <a href={call.joinUrl} target="_blank" rel="noreferrer" className={primary} onClick={() => setJoined(call.eventId)}>
          Join on {call.kind === 'zoom' ? 'Zoom' : call.kind === 'teams' ? 'Teams' : 'the call'}
        </a>
      )
  } else {
    actions = (
      <>
        <button type="button" className={primary} disabled={recorder.busy} onClick={() => void recorder.start({ ...base, mode: 'system' })}>
          Record a phone call
        </button>
        <button type="button" className={btn} disabled={recorder.busy} onClick={() => void recorder.start({ ...base, mode: 'mic' })}>
          In person
        </button>
      </>
    )
  }

  const step2 = joined === call.eventId
  return (
    <section
      role="dialog"
      aria-label={`Call starting: ${call.title}`}
      className="panel fixed right-4 top-16 z-[64] w-[min(24rem,calc(100vw-2rem))] p-4 shadow-xl"
    >
      <p className="os-eyebrow">Call {startsIn(call.startAt, now)}</p>
      <p className="mt-0.5 truncate text-sm font-semibold">{call.title}</p>
      <p className="mt-1 text-xs text-[var(--text-3)]">
        {step2
          ? call.kind === 'meet'
            ? 'Once you are in the call, record it: pick the Meet tab and keep "Also share tab audio" ticked.'
            : 'Once you are in the call, record it: pick "Entire screen" and tick "Also share system audio".'
          : 'Take it here and Trailhead writes the notes and files them in Meetings when it ends.'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {actions}
        <button type="button" className="ml-auto text-xs text-[var(--text-3)] hover:underline" onClick={dismiss}>
          Not this one
        </button>
      </div>
    </section>
  )
}
