'use client'

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import OutcomeLogger from '@/components/sales/OutcomeLogger'
import { logPhoneCall } from '@/lib/calls/phone-actions'
import { whatsAppWebHref } from '@/lib/phone'
import { callMinutes, type CallTimes } from '@/lib/calls/phone-timing'
import { useRecorder } from '@/components/recorder/RecorderProvider'
import { canCaptureCallAudio } from '@/lib/recorder/capture'
import { FollowUpPrompt } from '@/components/os/crm/Reminders'

// Phone calls go out through the user's own phone (tap on a phone, or an
// iPhone ringing from a Mac). We can't see the call itself, so we time how
// long the page was in the background and ask for the outcome when the user
// comes back. Kept in sessionStorage because mobile browsers often reload the
// tab after a long call.

export interface PhoneCallTarget {
  phone: string
  label: string
  contactId?: string | null
  accountId?: string | null
  /** Contact is on a sales list: log with the outcome codes and move the stage. */
  salesScope?: boolean
  /** How the call goes out: the phone's own dialler (default) or WhatsApp. */
  via?: 'phone' | 'whatsapp'
}

interface PendingCall extends PhoneCallTarget, CallTimes {}

interface PhoneCallContextValue {
  begin: (target: PhoneCallTarget) => void
}

const PhoneCallContext = createContext<PhoneCallContextValue | null>(null)
const STORE_KEY = 'trailhead-phone-call'
/** Ignore focus blips (the "Open FaceTime?" prompt) shorter than this. */
const MIN_AWAY_MS = 5000
/** Forget a call nobody logged after this long. */
const STALE_MS = 6 * 60 * 60 * 1000

export function usePhoneCalls(): PhoneCallContextValue | null {
  return useContext(PhoneCallContext)
}

function save(call: PendingCall | null) {
  try {
    if (call) window.sessionStorage.setItem(STORE_KEY, JSON.stringify(call))
    else window.sessionStorage.removeItem(STORE_KEY)
  } catch {
    // Private mode: the prompt still works for this page view.
  }
}

function load(): PendingCall | null {
  try {
    const raw = window.sessionStorage.getItem(STORE_KEY)
    if (!raw) return null
    const call = JSON.parse(raw) as PendingCall
    if (!call?.phone || Date.now() - call.startedAt > STALE_MS) return null
    return call
  } catch {
    return null
  }
}

export default function PhoneCallProvider({ children }: { children: ReactNode }) {
  const [call, setCall] = useState<PendingCall | null>(null)
  const callRef = useRef<PendingCall | null>(null)

  const update = useCallback((next: PendingCall | null) => {
    callRef.current = next
    save(next)
    setCall(next)
  }, [])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const stored = load()
      if (stored) update(stored.endedAt ? stored : { ...stored, endedAt: stored.awayAt ? Date.now() : null })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [update])

  useEffect(() => {
    let leftAt: number | null = null
    const away = () => {
      const c = callRef.current
      if (!c || c.endedAt) return
      leftAt = Date.now()
      // Persist straight away: a mobile browser may reload the tab while the call runs.
      if (!c.awayAt) update({ ...c, awayAt: leftAt })
    }
    const back = () => {
      const c = callRef.current
      if (!c || c.endedAt || leftAt === null) return
      const gone = Date.now() - leftAt
      leftAt = null
      if (gone >= MIN_AWAY_MS) update({ ...c, endedAt: Date.now() })
    }
    const onVisibility = () => (document.visibilityState === 'hidden' ? away() : back())
    window.addEventListener('blur', away)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', away)
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [update])

  const begin = useCallback(
    (target: PhoneCallTarget) => update({ ...target, startedAt: Date.now(), awayAt: null, endedAt: null }),
    [update],
  )

  return (
    <PhoneCallContext.Provider value={{ begin }}>
      {children}
      {call ? <PhoneCallPanel key={call.startedAt} call={call} onChange={update} /> : null}
    </PhoneCallContext.Provider>
  )
}

function useTick(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [active])
  return now
}

function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function PhoneCallPanel({ call, onChange }: { call: PendingCall; onChange: (c: PendingCall | null) => void }) {
  const router = useRouter()
  const uid = useId()
  const now = useTick(!call.endedAt)
  const [connected, setConnected] = useState(true)
  const [minutes, setMinutes] = useState(() => (call.endedAt ? String(callMinutes(call) || '') : ''))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const canLog = Boolean(call.contactId || call.accountId)
  const whatsApp = call.via === 'whatsapp'
  const webHref = whatsApp ? whatsAppWebHref(call.phone) : null
  const recorder = useRecorder()
  const recordTitle = `Call with ${call.label}`
  const recording = recorder?.session?.title === recordTitle

  function end() {
    if (recording) void recorder?.stop()
    const ended = { ...call, endedAt: Date.now() }
    setMinutes(String(callMinutes(ended) || ''))
    onChange(ended)
  }

  function close(refresh: boolean) {
    if (recording) void recorder?.stop()
    onChange(null)
    if (refresh) router.refresh()
  }

  async function saveCall() {
    setSaving(true)
    setError(null)
    const res = await logPhoneCall({
      contactId: call.contactId,
      accountId: call.accountId,
      label: call.label,
      via: call.via ?? 'phone',
      connected,
      durationSeconds: connected && minutes ? Number(minutes) * 60 : null,
      note,
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    // Offer a follow-up before closing; the timeline refreshes either way.
    setSaved(true)
    router.refresh()
  }

  const input = 'os-input w-full px-3 py-2 text-sm'

  return (
    <section
      role="dialog"
      aria-label={`${whatsApp ? 'WhatsApp' : 'Phone'} call with ${call.label}`}
      className="panel fixed bottom-20 right-3 z-[60] w-[min(24rem,calc(100vw-1.5rem))] p-4 shadow-xl lg:bottom-4 lg:right-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="os-eyebrow">{call.endedAt ? 'Log the call' : whatsApp ? 'Calling on WhatsApp' : 'Calling on your phone'}</p>
          <p className="truncate text-sm font-semibold">{call.label}</p>
          <p className="text-xs text-[color:var(--text-2)]">
            {call.phone}
            {call.endedAt ? (minutes ? ` · about ${minutes} min` : '') : ` · ${elapsed(now - (call.awayAt ?? call.startedAt))}`}
          </p>
        </div>
        <button type="button" onClick={() => close(false)} className="tap text-xs text-[color:var(--text-3)] hover:underline">
          {call.endedAt ? 'Skip' : 'Cancel'}
        </button>
      </div>

      {!call.endedAt ? (
        <div className="mt-3 space-y-2">
          {whatsApp ? (
            <p className="text-xs text-[color:var(--text-3)]">
              WhatsApp opens on {call.label}&rsquo;s chat. Press the phone icon at the top to ring them. Nothing opened? Install WhatsApp from the App Store, or{' '}
              {webHref ? (
                <a href={webHref} target="_blank" rel="noopener noreferrer" className="underline">open the chat on the web</a>
              ) : (
                'open the chat by hand'
              )}
              .
            </p>
          ) : (
            <p className="text-xs text-[color:var(--text-3)]">
              Nothing ringing? On a Mac, turn on Calls from iPhone in FaceTime settings, or dial the number by hand.
            </p>
          )}
          {recorder && canCaptureCallAudio() && !recording ? (
            <div className="rounded-control border border-[var(--border)] p-2.5">
              <button
                type="button"
                className="btn btn-sm w-full"
                disabled={recorder.busy || !!recorder.session}
                onClick={() =>
                  void recorder.start({
                    mode: 'system',
                    title: recordTitle,
                    contactId: call.contactId ?? null,
                    accountId: call.accountId ?? null,
                  })
                }
              >
                <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full bg-red-500" />
                Record and write up this call
              </button>
              <p className="mt-1.5 text-[11px] leading-snug text-[color:var(--text-3)]">
                Pick &ldquo;Entire screen&rdquo; and tick &ldquo;Also share system audio&rdquo;. The notes file on {call.label} when you end the call.
              </p>
            </div>
          ) : recording ? (
            <p className="text-xs font-semibold text-[color:var(--red-strong)]">Recording. The notes file themselves when the call ends.</p>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm w-full" onClick={end}>
            Call ended, log it
          </button>
        </div>
      ) : saved ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-semibold text-[color:var(--green-strong)]">Saved to the timeline.</p>
          <FollowUpPrompt
            contactId={call.contactId ?? null}
            accountId={call.accountId ?? null}
            defaultTitle={`Follow up with ${call.label.split(/\s+/)[0] || call.label}`}
            onDone={() => close(false)}
          />
        </div>
      ) : call.salesScope && call.contactId ? (
        <div className="mt-3">
          <OutcomeLogger contactId={call.contactId} compact initialMinutes={Number(minutes) || null} onLogged={() => close(true)} />
        </div>
      ) : canLog ? (
        <div className="mt-3 space-y-3">
          <div role="group" aria-label="Did you speak?" className="flex gap-1.5">
            {[
              { v: true, l: 'Spoke' },
              { v: false, l: 'No answer' },
            ].map((o) => (
              <button
                key={o.l}
                type="button"
                aria-pressed={connected === o.v}
                onClick={() => setConnected(o.v)}
                className={`tap rounded-control border px-2.5 py-1.5 text-xs font-semibold ${
                  connected === o.v
                    ? 'border-[var(--accent-strong)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                    : 'border-[var(--border)] bg-[var(--surface)]'
                }`}
              >
                {o.l}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <div>
              <label className="field-label block" htmlFor={`${uid}-note`}>Note</label>
              <textarea id={`${uid}-note`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={input} placeholder="What was said?" />
            </div>
            <div>
              <label className="field-label block" htmlFor={`${uid}-mins`}>Minutes</label>
              <input id={`${uid}-mins`} type="number" min={0} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={input} disabled={!connected} />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={saveCall}>
              {saving ? 'Saving…' : 'Save to timeline'}
            </button>
            {error ? <span role="status" className="text-xs text-[color:var(--red-strong)]">{error}</span> : null}
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <button type="button" className="btn btn-sm" onClick={() => close(false)}>Done</button>
        </div>
      )}
    </section>
  )
}
