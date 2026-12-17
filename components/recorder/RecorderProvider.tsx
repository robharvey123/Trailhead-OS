'use client'

import Link from 'next/link'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CaptureError, openStreams, PieceRecorder, stopStreams, type CaptureMode, type CaptureStreams, type Piece } from '@/lib/recorder/capture'

// The OS's own call recorder. One recording at a time for the whole OS: it
// keeps going while you move between pages. Pieces are transcribed as the call
// goes, so stopping only leaves the write-up, which files itself in Meetings.

export interface StartOptions {
  mode: CaptureMode
  title?: string
  calendarEventId?: string | null
  callRoomId?: string | null
  /** Who the call is with, for filing a phone call. */
  accountId?: string | null
  contactId?: string | null
  /** Started for the user (a call opening), not by a Record click: never fail for want of a share. */
  auto?: boolean
}

interface Session {
  id: string
  title: string
  mode: CaptureMode
  startedAt: number
  eventId: string | null
}

type Outcome =
  | { kind: 'filed'; title: string; url: string; where: string | null; actions: number }
  | { kind: 'empty'; title: string }
  | { kind: 'failed'; title: string; error: string; recordingId: string }

interface RecorderContextValue {
  /** The live recording, if any. */
  session: Session | null
  busy: boolean
  /** Writing up a recording that has just stopped. */
  finishing: boolean
  /**
   * A call screen shows the live recording in its own control bar. While set,
   * the floating pill hides during recording and sits at the top otherwise, so
   * it never covers the call's controls.
   */
  setInline: (inline: boolean) => void
  start: (options: StartOptions) => Promise<boolean>
  stop: () => Promise<void>
}

const RecorderContext = createContext<RecorderContextValue | null>(null)
const STORE_KEY = 'trailhead-recording'
/** Stop on its own after this long with no speech on either side. */
const QUIET_STOP_MS = 15 * 60 * 1000

export function useRecorder(): RecorderContextValue | null {
  return useContext(RecorderContext)
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`)
  return json
}

async function uploadPiece(recordingId: string, stream: 'me' | 'them', piece: Piece) {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const form = new FormData()
    form.append('stream', stream)
    form.append('seq', String(piece.seq))
    form.append('offset_ms', String(piece.offsetMs))
    form.append('duration_ms', String(piece.durationMs))
    form.append('audio', piece.blob, `${stream}-${piece.seq}.webm`)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/pieces`, { method: 'POST', body: form })
      if (res.ok) return
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `Upload failed (${res.status})`)
      }
      lastError = new Error(`Upload failed (${res.status})`)
    } catch (error) {
      lastError = error
    }
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
  }
  throw lastError
}

function describeLinks(links: { accounts: number; contacts: number; engagement: boolean; project: boolean } | null) {
  if (!links) return null
  const parts: string[] = []
  if (links.engagement) parts.push('engagement')
  if (links.project) parts.push('project')
  if (links.accounts) parts.push(links.accounts === 1 ? 'account' : `${links.accounts} accounts`)
  if (links.contacts) parts.push(links.contacts === 1 ? 'contact' : `${links.contacts} contacts`)
  return parts.length ? `Filed on the ${parts.join(', ')}` : 'Not filed on anything yet: open it to file it'
}

export default function RecorderProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'finishing'>('idle')
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [inline, setInline] = useState(false)

  const sessionRef = useRef<Session | null>(null)
  const streamsRef = useRef<CaptureStreams | null>(null)
  const recordersRef = useRef<PieceRecorder[]>([])
  const uploadsRef = useRef<Promise<void>[]>([])
  const failedRef = useRef(0)
  const stoppingRef = useRef(false)
  const startingRef = useRef(false)

  const finish = useCallback(async (recordingId: string, title: string, endedAt: string) => {
    setPhase('finishing')
    try {
      const result = await post<{
        status: 'filed' | 'empty'
        url: string | null
        title: string
        links: { accounts: number; contacts: number; engagement: boolean; project: boolean } | null
        openActions: number
      }>(`/api/recordings/${recordingId}/finish`, { ended_at: endedAt })
      if (result.status === 'empty' || !result.url) setOutcome({ kind: 'empty', title })
      else
        setOutcome({
          kind: 'filed',
          title: result.title,
          url: result.url,
          where: describeLinks(result.links),
          actions: result.openActions,
        })
      window.sessionStorage.removeItem(STORE_KEY)
    } catch (error) {
      setOutcome({
        kind: 'failed',
        title,
        recordingId,
        error: error instanceof Error ? error.message : 'The write-up failed',
      })
    } finally {
      setPhase('idle')
    }
  }, [])

  const stop = useCallback(async () => {
    const current = sessionRef.current
    if (!current || stoppingRef.current) return
    stoppingRef.current = true
    const endedAt = new Date().toISOString()
    setPhase('finishing')
    await Promise.all(recordersRef.current.map((r) => r.stop()))
    recordersRef.current = []
    stopStreams(streamsRef.current)
    streamsRef.current = null
    sessionRef.current = null
    setSession(null)
    setWarning(null)
    await Promise.allSettled(uploadsRef.current)
    uploadsRef.current = []
    stoppingRef.current = false
    await finish(current.id, current.title, endedAt)
  }, [finish])

  const start = useCallback(
    async (options: StartOptions): Promise<boolean> => {
      if (sessionRef.current || startingRef.current) return !!sessionRef.current
      startingRef.current = true
      setBusy(true)
      setOutcome(null)
      setNotice(null)
      let streams: CaptureStreams | null = null
      try {
        // The share picker must open straight from the click, before any request.
        streams = await openStreams(options.mode, { micFallback: options.auto })
        const recording = await post<{ id: string; title: string }>('/api/recordings', {
          title: options.title,
          mode: options.mode,
          calendarEventId: options.calendarEventId ?? null,
          callRoomId: options.callRoomId ?? null,
          accountId: options.accountId ?? null,
          contactId: options.contactId ?? null,
        })
        const startedAt = Date.now()
        const next: Session = {
          id: recording.id,
          title: recording.title,
          mode: options.mode,
          startedAt,
          eventId: options.calendarEventId ?? null,
        }
        failedRef.current = 0
        const onPiece = (stream: 'me' | 'them') => (piece: Piece) => {
          const upload = uploadPiece(recording.id, stream, piece).catch((error: unknown) => {
            failedRef.current += 1
            const parts = `${failedRef.current} part${failedRef.current === 1 ? '' : 's'} of the call`
            const reason = error instanceof Error && !/fetch|network|Upload failed/i.test(error.message) ? error.message : null
            setWarning(reason ? `${parts} could not be transcribed: ${reason}` : `${parts} could not be sent. Check your connection.`)
          })
          uploadsRef.current.push(upload)
        }
        const recorders = [new PieceRecorder(streams.me, startedAt, onPiece('me'))]
        if (streams.them) recorders.push(new PieceRecorder(streams.them, startedAt, onPiece('them')))
        recorders.forEach((r) => r.start())

        // Sharing stopped, or the shared call tab closed: the call is over.
        streams.them?.getAudioTracks()[0]?.addEventListener('ended', () => void stop())

        streamsRef.current = streams
        recordersRef.current = recorders
        sessionRef.current = next
        window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ id: next.id, title: next.title }))
        setSession(next)
        return true
      } catch (error) {
        stopStreams(streams)
        setNotice(error instanceof CaptureError || error instanceof Error ? error.message : 'Could not start recording')
        return false
      } finally {
        startingRef.current = false
        setBusy(false)
      }
    },
    [stop]
  )

  // A recording cut off by a reload or a closed tab still gets written up from
  // what was sent before it stopped.
  useEffect(() => {
    const raw = window.sessionStorage.getItem(STORE_KEY)
    if (!raw) return
    try {
      const { id, title } = JSON.parse(raw) as { id: string; title: string }
      if (id) void finish(id, title, new Date().toISOString())
    } catch {
      window.sessionStorage.removeItem(STORE_KEY)
    }
  }, [finish])

  // Leaving mid-call would cut the recording short, so ask first.
  useEffect(() => {
    if (!session) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [session])

  // A long silence on both sides means the call ended and nobody pressed Stop.
  useEffect(() => {
    if (!session) return
    const t = window.setInterval(() => {
      const last = Math.max(...recordersRef.current.map((r) => r.lastSpeechAt))
      if (Date.now() - last > QUIET_STOP_MS) void stop()
    }, 30_000)
    return () => window.clearInterval(t)
  }, [session, stop])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 9000)
    return () => window.clearTimeout(t)
  }, [notice])

  useEffect(() => {
    if (outcome?.kind !== 'filed' && outcome?.kind !== 'empty') return
    const t = window.setTimeout(() => setOutcome(null), 30_000)
    return () => window.clearTimeout(t)
  }, [outcome])

  const finishing = phase === 'finishing'
  const value = useMemo<RecorderContextValue>(
    () => ({ session, busy, finishing, setInline, start, stop }),
    [session, busy, finishing, start, stop]
  )

  return (
    <RecorderContext.Provider value={value}>
      {children}
      <RecorderStatus
        session={inline ? null : session}
        inline={inline}
        finishing={finishing && !inline}
        outcome={outcome}
        notice={notice}
        warning={warning}
        onStop={() => void stop()}
        onRetry={(o) => {
          setOutcome(null)
          void finish(o.recordingId, o.title, new Date().toISOString())
        }}
        onDismiss={() => {
          setOutcome(null)
          setNotice(null)
        }}
      />
    </RecorderContext.Provider>
  )
}

export function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (since === null) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [since])
  if (since === null) return ''
  const s = Math.max(0, Math.floor((now - since) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`
}

const MODE_LABEL: Record<CaptureMode, string> = {
  daily: 'Recording this call',
  tab: 'Recording the call tab',
  system: 'Recording your computer\'s audio',
  mic: 'Recording your microphone',
}

function RecorderStatus({
  session,
  inline,
  finishing,
  outcome,
  notice,
  warning,
  onStop,
  onRetry,
  onDismiss,
}: {
  session: Session | null
  inline: boolean
  finishing: boolean
  outcome: Outcome | null
  notice: string | null
  warning: string | null
  onStop: () => void
  onRetry: (o: Extract<Outcome, { kind: 'failed' }>) => void
  onDismiss: () => void
}) {
  const elapsed = useElapsed(session?.startedAt ?? null)
  const box = `fixed ${inline ? 'top-14' : 'bottom-4'} left-1/2 -translate-x-1/2 z-[66] flex max-w-[min(26rem,calc(100vw-2rem))] items-center gap-3 rounded-pill border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-sm shadow-lg`

  if (session) {
    return (
      <div role="status" className={box} aria-label={`${MODE_LABEL[session.mode]}: ${session.title}`}>
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden />
        <div className="min-w-0">
          <p className="truncate font-semibold">{session.title}</p>
          <p className="text-xs text-[var(--text-3)]">
            {MODE_LABEL[session.mode]} · {elapsed}
            {warning ? <span className="text-[var(--red-strong)]"> · {warning}</span> : null}
          </p>
        </div>
        <button type="button" className="btn btn-sm shrink-0" onClick={onStop}>
          Stop and file
        </button>
      </div>
    )
  }
  if (finishing) {
    return (
      <div role="status" className={box}>
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[var(--accent-strong)]" aria-hidden />
        Writing up the call and filing it…
      </div>
    )
  }
  if (outcome?.kind === 'filed') {
    return (
      <div role="status" className={box}>
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
        <div className="min-w-0">
          <p className="truncate font-semibold">Saved to Meetings: {outcome.title}</p>
          <p className="text-xs text-[var(--text-3)]">
            {outcome.where}
            {outcome.actions ? ` · ${outcome.actions} action${outcome.actions === 1 ? '' : 's'} to review` : ''}
          </p>
        </div>
        <Link href={outcome.url} className="btn btn-primary btn-sm shrink-0" onClick={onDismiss}>
          Open
        </Link>
      </div>
    )
  }
  if (outcome?.kind === 'empty') {
    return (
      <div role="status" className={box}>
        Nothing was said in &ldquo;{outcome.title}&rdquo;, so there was nothing to file.
        <button type="button" className="text-xs underline" onClick={onDismiss}>
          Close
        </button>
      </div>
    )
  }
  if (outcome?.kind === 'failed') {
    return (
      <div role="alert" className={`${box} border-[var(--red-strong)]`}>
        <div className="min-w-0">
          <p className="truncate font-semibold">Couldn&rsquo;t file &ldquo;{outcome.title}&rdquo;</p>
          <p className="text-xs text-[var(--red-strong)]">{outcome.error}</p>
        </div>
        <button type="button" className="btn btn-sm shrink-0" onClick={() => onRetry(outcome)}>
          Try again
        </button>
      </div>
    )
  }
  if (notice) {
    return (
      <div role="alert" className={box}>
        <span className="min-w-0">{notice}</span>
        <button type="button" className="text-xs underline" onClick={onDismiss}>
          Close
        </button>
      </div>
    )
  }
  return null
}
