'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createReminder, setReminder } from '@/app/(os)/reminders/actions'
import { deleteTasks } from '@/app/(os)/my-work/actions'
import { isSubscribed, pushSupported, subscribeToPush } from '@/lib/push/client'
import {
  fromLocalInput,
  reminderLabel,
  reminderPresets,
  snoozePresets,
  toLocalInput,
  type ReminderPreset,
} from '@/lib/tasks/reminders'

export const BellIcon = ({ className = 'h-3.5 w-3.5' }: { className?: string }) => (
  <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
    <path
      d="M10 3a4.5 4.5 0 0 0-4.5 4.5v2.8L4 13h12l-1.5-2.7V7.5A4.5 4.5 0 0 0 10 3zM8.2 15.5a1.9 1.9 0 0 0 3.6 0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

const chip =
  'rounded-pill border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[color:var(--text-2)] transition hover:border-[var(--accent)] hover:text-[color:var(--accent-strong)] disabled:opacity-50'

/**
 * Ask once for browser notifications, at the moment it matters: just after
 * a reminder is set. Silent when push is unsupported, blocked or already on.
 */
export function PushNudge({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<'hidden' | 'ask' | 'busy' | 'on'>('hidden')
  useEffect(() => {
    let live = true
    void (async () => {
      if (!pushSupported() || !process.env.NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC) return
      if (Notification.permission === 'denied') return
      const sub = await isSubscribed()
      if (live && !sub) setState('ask')
    })()
    return () => { live = false }
  }, [])
  if (state === 'hidden') return null
  if (state === 'on') return <p className="text-xs font-semibold text-[color:var(--green-strong)]">Notifications on for this device.</p>
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-control bg-[var(--accent-dim)] px-3 py-2 text-xs text-[color:var(--text-2)] ${compact ? '' : 'mt-2'}`}>
      <BellIcon className="h-4 w-4 shrink-0 text-[color:var(--accent-strong)]" />
      <span className="min-w-0 flex-1">Get a browser notification when reminders are due.</span>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy')
          const sub = await subscribeToPush()
          if (sub) setState('on')
          else {
            setState(Notification.permission === 'denied' ? 'hidden' : 'ask')
            if (Notification.permission !== 'denied') toast.error('Could not turn on notifications')
          }
        }}
      >
        {state === 'busy' ? 'Turning on…' : 'Turn on'}
      </button>
    </div>
  )
}

/** Shared body: title, one-tap times, or a custom time. Calls onPick with the chosen instant. */
function TimePicker({
  presets,
  busy,
  onPick,
  initialCustom,
}: {
  presets: ReminderPreset[]
  busy: boolean
  onPick: (at: Date) => void
  initialCustom?: string
}) {
  const [custom, setCustom] = useState(initialCustom ?? '')
  const [showCustom, setShowCustom] = useState(false)
  const at = custom ? fromLocalInput(custom) : null
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p) => (
          <button key={p.id} type="button" className={chip} disabled={busy} onClick={() => onPick(p.at)}>
            {p.label}
          </button>
        ))}
        <button type="button" className={chip} disabled={busy} aria-expanded={showCustom} onClick={() => setShowCustom((v) => !v)}>
          Pick a time
        </button>
      </div>
      {showCustom ? (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="datetime-local"
            value={custom}
            min={toLocalInput(new Date())}
            onChange={(e) => setCustom(e.target.value)}
            className="os-input min-w-0 flex-1 px-2 py-1.5 text-xs"
            aria-label="Remind me at"
          />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || !at} onClick={() => at && onPick(at)}>
            Set
          </button>
        </div>
      ) : null}
    </div>
  )
}

function useSetReminder(link: { contactId?: string | null; accountId?: string | null }) {
  const router = useRouter()
  const [busy, start] = useTransition()
  function save(title: string, at: Date, after?: () => void) {
    start(async () => {
      const res = await createReminder({ title, remindAt: at.toISOString(), contactId: link.contactId ?? null, accountId: link.accountId ?? null })
      if (res.error || !res.id) { toast.error(res.error ?? 'Could not set the reminder'); return }
      const id = res.id
      toast.success(`Reminder set: ${reminderLabel(at.toISOString())}`, {
        action: {
          label: 'Undo',
          onClick: async () => { await deleteTasks([id]); router.refresh() },
        },
      })
      after?.()
      router.refresh()
    })
  }
  return { busy, save }
}

/**
 * "Remind me" on a contact or account: a small popover with a what box and
 * one-tap times. Creates a follow-up task with a reminder time.
 */
export function RemindMeButton({
  contactId = null,
  accountId = null,
  defaultTitle,
  className = 'btn btn-ghost btn-sm',
}: {
  contactId?: string | null
  accountId?: string | null
  defaultTitle: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState(defaultTitle)
  const [justSet, setJustSet] = useState(false)
  const close = useMemo(() => () => { setOpen(false); setJustSet(false) }, [])
  const ref = useOutside(open, close)
  const { busy, save } = useSetReminder({ contactId, accountId })
  const presets = useMemo(() => (open ? reminderPresets() : []), [open])

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className={`${className} inline-flex items-center gap-1.5`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setTitle(defaultTitle); setJustSet(false); setOpen((v) => !v) }}
      >
        <BellIcon />
        Remind me
      </button>
      {open ? (
        <div role="dialog" aria-label="Set a reminder" className="absolute right-0 z-30 mt-1 w-[min(20rem,calc(100vw-2rem))] rounded-card border border-[var(--border)] bg-[var(--bg)] p-3 shadow-[var(--shadow-lg)]">
          {justSet ? (
            <>
              <p className="text-sm font-semibold text-[color:var(--text)]">Reminder set.</p>
              <PushNudge />
              <div className="mt-2 flex justify-end">
                <button type="button" className="btn btn-ghost btn-sm" onClick={close}>Done</button>
              </div>
            </>
          ) : (
            <>
              <label className="field-label block" htmlFor="remind-title">Remind me to</label>
              <input
                id="remind-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="os-input mb-2.5 mt-1 w-full px-3 py-2 text-sm"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
              />
              <TimePicker
                presets={presets}
                busy={busy || !title.trim()}
                onPick={(at) => save(title.trim(), at, () => setJustSet(true))}
              />
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Inline "Follow up?" row shown straight after logging a call, email or
 * meeting. One tap sets a reminder; No closes it.
 */
export function FollowUpPrompt({
  contactId = null,
  accountId = null,
  defaultTitle,
  onDone,
}: {
  contactId?: string | null
  accountId?: string | null
  defaultTitle: string
  onDone: () => void
}) {
  const { busy, save } = useSetReminder({ contactId, accountId })
  const presets = useMemo(() => reminderPresets().filter((p) => ['tomorrow', 'next-week', '2w'].includes(p.id)), [])
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-dashed border-[var(--border)] px-3 py-2" role="group" aria-label="Set a follow-up">
      <span className="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-[color:var(--text-2)]">
        <BellIcon /> Follow up?
      </span>
      <div className="min-w-0 flex-1">
        <TimePicker presets={presets} busy={busy} onPick={(at) => save(defaultTitle, at, onDone)} />
      </div>
      <button type="button" className="text-xs font-semibold text-[color:var(--text-3)] hover:text-[color:var(--text)]" onClick={onDone}>
        No
      </button>
    </div>
  )
}

/** Small snooze control for a reminder row: one-tap later times, or clear. */
export function SnoozeButton({ taskId, remindAt, onChanged }: { taskId: string; remindAt?: string | null; onChanged?: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const close = useMemo(() => () => setOpen(false), [])
  const ref = useOutside(open, close)
  const [busy, start] = useTransition()
  const presets = useMemo(() => (open ? snoozePresets() : []), [open])

  function move(at: Date | null) {
    start(async () => {
      const res = await setReminder(taskId, at ? at.toISOString() : null)
      if (res.error) { toast.error(res.error); return }
      toast.success(at ? `Snoozed to ${reminderLabel(at.toISOString())}` : 'Reminder cleared')
      setOpen(false)
      onChanged?.()
      router.refresh()
    })
  }

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        className="rounded-control px-1.5 py-1 text-xs font-semibold text-[color:var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[color:var(--text)]"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Snooze
      </button>
      {open ? (
        <div role="dialog" aria-label="Snooze reminder" className="absolute right-0 z-30 mt-1 w-[min(18rem,calc(100vw-2rem))] rounded-card border border-[var(--border)] bg-[var(--bg)] p-3 shadow-[var(--shadow-lg)]">
          <TimePicker presets={presets} busy={busy} onPick={(at) => move(at)} initialCustom={remindAt ? toLocalInput(remindAt) : undefined} />
          {remindAt ? (
            <button type="button" className="mt-2 text-xs font-semibold text-[color:var(--text-3)] hover:text-[color:var(--red-strong)]" disabled={busy} onClick={() => move(null)}>
              Clear reminder
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Bell chip with the reminder time, red once due. */
export function ReminderChip({ remindAt }: { remindAt: string }) {
  const [now] = useState(() => new Date())
  const due = new Date(remindAt).getTime() <= now.getTime()
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold ${due ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--accent-strong)]'}`}>
      <BellIcon className="h-3 w-3" />
      {reminderLabel(remindAt, now)}
    </span>
  )
}
