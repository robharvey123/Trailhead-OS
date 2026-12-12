'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { joinCall, leaveCall, startCall } from '@/app/(os)/calls/actions'
import type { NewCallInput } from '@/lib/calls/rooms'
import { useRecorder } from '@/components/recorder/RecorderProvider'

// One live call for the whole OS. The call sits in a dock that stays mounted
// while you move between pages, so the call never drops. The dock can sit
// beside the page, shrink to a floating window or fill the screen.

export type DockMode = 'side' | 'mini' | 'full'

interface ActiveCall {
  id: string
  title: string
  url: string
  token: string
}

interface CallContextValue {
  active: ActiveCall | null
  mode: DockMode
  busy: boolean
  error: string | null
  start: (input: NewCallInput) => Promise<void>
  join: (roomId: string) => Promise<void>
  leave: () => void
  setMode: (mode: DockMode) => void
  clearError: () => void
}

const CallContext = createContext<CallContextValue | null>(null)
const STORE_KEY = 'trailhead-call'

export function useCalls(): CallContextValue {
  const ctx = useContext(CallContext)
  if (!ctx) throw new Error('useCalls must be used inside CallProvider')
  return ctx
}

/** The call context, or null where calls are not available (seat pages). */
export function useOptionalCalls(): CallContextValue | null {
  return useContext(CallContext)
}

/** True when the dock takes the right-hand side, so the page should make room. */
export function useCallDockSide(): boolean {
  const ctx = useContext(CallContext)
  return !!ctx?.active && ctx.mode === 'side'
}

function defaultMode(): DockMode {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches ? 'side' : 'full'
}

export default function CallProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActiveCall | null>(null)
  const [mode, setMode] = useState<DockMode>('side')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rejoinId, setRejoinId] = useState<string | null>(null)

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setRejoinId(window.sessionStorage.getItem(STORE_KEY)))
    return () => window.cancelAnimationFrame(frame)
  }, [])

  // Closing the tab mid-call would drop it, so ask first.
  useEffect(() => {
    if (!active) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active])

  const recorder = useRecorder()
  const recorderRef = useRef(recorder)
  useEffect(() => {
    recorderRef.current = recorder
  }, [recorder])

  const open = useCallback((call: ActiveCall) => {
    window.sessionStorage.setItem(STORE_KEY, call.id)
    setRejoinId(null)
    setMode(defaultMode())
    setActive(call)
    // Every call in the OS is written up and filed: start recording straight
    // away, still inside the click's activation so the share picker can open.
    // If the share is skipped it records the mic alone rather than nothing.
    const rec = recorderRef.current
    if (rec && !rec.session) void rec.start({ mode: 'daily', title: call.title, callRoomId: call.id, auto: true })
  }, [])

  const start = useCallback(
    async (input: NewCallInput) => {
      setBusy(true)
      setError(null)
      const res = await startCall(input)
      setBusy(false)
      if (res.error !== undefined) setError(res.error)
      else open(res.call)
    },
    [open]
  )

  const join = useCallback(
    async (roomId: string) => {
      if (active?.id === roomId) return
      setBusy(true)
      setError(null)
      const res = await joinCall(roomId)
      setBusy(false)
      if (res.error !== undefined) {
        setError(res.error)
        window.sessionStorage.removeItem(STORE_KEY)
        setRejoinId(null)
      } else open(res.call)
    },
    [active, open]
  )

  const leave = useCallback(() => {
    if (!active) return
    const id = active.id
    setActive(null)
    window.sessionStorage.removeItem(STORE_KEY)
    setNotice('Call ended. It goes into Meetings once everyone has left.')
    void leaveCall(id).then((res) => {
      if (res.error === undefined && (res.outcome === 'logged' || res.outcome === 'linked')) {
        setNotice('Call saved to Meetings.')
      }
    })
  }, [active])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(t)
  }, [notice])

  const value = useMemo<CallContextValue>(
    () => ({ active, mode, busy, error, start, join, leave, setMode, clearError: () => setError(null) }),
    [active, mode, busy, error, start, join, leave]
  )

  return (
    <CallContext.Provider value={value}>
      {children}
      {active ? <CallDock call={active} mode={mode} onMode={setMode} onLeave={leave} /> : null}
      {!active && rejoinId ? (
        <div className="fixed bottom-4 right-4 z-[60] flex items-center gap-3 rounded-pill border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-sm shadow-lg">
          <span className="text-[var(--text-2)]">You were in a call</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => join(rejoinId)} disabled={busy}>
            {busy ? 'Joining…' : 'Rejoin'}
          </button>
          <button
            type="button"
            className="text-xs text-[var(--text-3)] hover:text-[var(--text)]"
            onClick={() => {
              window.sessionStorage.removeItem(STORE_KEY)
              setRejoinId(null)
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {notice || error ? (
        <div
          role="status"
          className={`fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 rounded-pill border px-4 py-2 text-sm shadow-lg ${
            error
              ? 'border-[var(--red-strong)] bg-[var(--bg)] text-[var(--red-strong)]'
              : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
          }`}
        >
          {error ?? notice}
          {error ? (
            <button type="button" className="ml-3 text-xs underline" onClick={() => setError(null)}>
              Close
            </button>
          ) : null}
        </div>
      ) : null}
    </CallContext.Provider>
  )
}

const DOCK_CLASSES: Record<DockMode, string> = {
  side: 'fixed inset-y-0 right-0 z-[55] flex w-full flex-col border-l border-[var(--border)] bg-[#0b1220] shadow-2xl lg:w-[26rem]',
  mini: 'fixed bottom-4 right-4 z-[55] flex h-60 w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-card border border-[var(--border)] bg-[#0b1220] shadow-2xl',
  full: 'fixed inset-0 z-[65] flex flex-col bg-[#0b1220]',
}

function CallDock({
  call,
  mode,
  onMode,
  onLeave,
}: {
  call: ActiveCall
  mode: DockMode
  onMode: (m: DockMode) => void
  onLeave: () => void
}) {
  const [copied, setCopied] = useState(false)
  const recorder = useRecorder()
  const recordingThis = recorder?.session?.mode === 'daily'
  // Same string for the life of the call, so resizing the dock never reloads it.
  const src = useMemo(() => `${call.url}?t=${encodeURIComponent(call.token)}`, [call.url, call.token])

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(call.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard blocked */
    }
  }

  const iconBtn =
    'rounded-control px-2 py-1 text-xs font-medium text-white/80 transition hover:bg-white/10 hover:text-white'

  return (
    <section aria-label={`Call: ${call.title}`} className={DOCK_CLASSES[mode]}>
      <header className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{call.title}</p>
        {recorder ? (
          <button
            type="button"
            aria-pressed={recordingThis}
            disabled={recorder.busy || (!!recorder.session && !recordingThis)}
            onClick={() =>
              recordingThis
                ? void recorder.stop()
                : void recorder.start({ mode: 'daily', title: call.title, callRoomId: call.id })
            }
            className={`hidden items-center gap-1.5 rounded-control px-2 py-1 text-xs font-semibold transition lg:inline-flex ${
              recordingThis ? 'bg-red-600 text-white hover:bg-red-500' : 'text-white/85 ring-1 ring-white/25 hover:bg-white/10 hover:text-white'
            }`}
            title={
              recordingThis
                ? 'Stop recording and file the notes in Meetings'
                : 'Record this call: Trailhead writes the notes and files them in Meetings'
            }
          >
            <span aria-hidden className={`h-2 w-2 rounded-full ${recordingThis ? 'animate-pulse bg-white' : 'bg-red-500'}`} />
            {recordingThis ? 'Stop' : 'Record'}
          </button>
        ) : null}
        {mode !== 'mini' ? (
          <button type="button" className={iconBtn} onClick={copyLink} title="Copy the link guests use to join">
            {copied ? 'Copied' : 'Guest link'}
          </button>
        ) : null}
        {mode !== 'side' ? (
          <button type="button" className={`${iconBtn} hidden lg:inline`} onClick={() => onMode('side')} title="Dock beside the page">
            Dock
          </button>
        ) : null}
        {mode !== 'mini' ? (
          <button type="button" className={iconBtn} onClick={() => onMode('mini')} title="Shrink to a floating window">
            Shrink
          </button>
        ) : null}
        {mode !== 'full' ? (
          <button type="button" className={iconBtn} onClick={() => onMode('full')} title="Full screen">
            Full
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            if (recordingThis) void recorder?.stop()
            onLeave()
          }}
          className="rounded-control bg-red-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-red-500"
        >
          Leave
        </button>
      </header>
      <iframe
        title={`Video call: ${call.title}`}
        src={src}
        allow="camera; microphone; fullscreen; display-capture; autoplay; clipboard-write"
        className="min-h-0 w-full flex-1 border-0"
      />
      {mode === 'side' ? (
        <p className="border-t border-white/10 px-3 py-2 text-[11px] leading-snug text-white/60">
          Guests open the guest link in any browser and knock. Let them in from the call. Keep working in Trailhead, the call stays here.
        </p>
      ) : null}
    </section>
  )
}
