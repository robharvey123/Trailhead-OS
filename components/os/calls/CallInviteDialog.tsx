'use client'

import { useState } from 'react'
import Modal from '@/components/ui/Modal'
import { prepareCallInvite, type CallInviteDraft } from '@/app/(os)/calls/actions'
import { useOptionalCalls } from './CallProvider'

const DURATIONS = [15, 30, 45, 60, 90]

function pad(n: number) {
  return String(n).padStart(2, '0')
}

/**
 * Next half hour at least 30 minutes out, as local date and time strings. Out
 * of hours (after 17:30 or before 08:00, or a weekend) it's the next weekday at 10:00.
 */
function defaultSlot(): { date: string; time: string } {
  const d = new Date(Date.now() + 30 * 60 * 1000)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60)
  const mins = d.getHours() * 60 + d.getMinutes()
  if (mins > 17 * 60 + 30 || mins < 8 * 60 || d.getDay() === 0 || d.getDay() === 6) {
    if (mins >= 8 * 60) d.setDate(d.getDate() + 1)
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1)
    d.setHours(10, 0, 0, 0)
  }
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/**
 * Step one of a call invite: now or later, how long, what it's called. Makes
 * the call room (and calendar entry for a later call) and hands the email to
 * the compose sheet so it can be checked before it goes.
 */
export default function CallInviteDialog({
  defaultTitle,
  contactId = null,
  accountId = null,
  greetingName = null,
  onClose,
  onDraft,
}: {
  defaultTitle: string
  contactId?: string | null
  accountId?: string | null
  greetingName?: string | null
  onClose: () => void
  onDraft: (draft: CallInviteDraft) => void
}) {
  const calls = useOptionalCalls()
  const slot = defaultSlot()
  const [when, setWhen] = useState<'now' | 'later'>('later')
  const [date, setDate] = useState(slot.date)
  const [time, setTime] = useState(slot.time)
  const [minutes, setMinutes] = useState(30)
  const [title, setTitle] = useState(defaultTitle)
  const [joinNow, setJoinNow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = 'os-input w-full rounded-control px-3 py-2 text-sm'

  async function submit() {
    setBusy(true)
    setError('')
    const startAt = when === 'later' ? new Date(`${date}T${time}`).toISOString() : null
    const res = await prepareCallInvite({ title, startAt, durationMinutes: minutes, contactId, accountId, greetingName })
    setBusy(false)
    if (res.error !== undefined) {
      setError(res.error)
      return
    }
    if (when === 'now' && joinNow && calls) void calls.join(res.draft.roomId)
    onDraft(res.draft)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Send a call invite"
      closeLabel="Close call invite"
      overlayClassName="p-4"
      panelClassName="w-full max-w-md rounded-card border border-[var(--border)] bg-[var(--bg)] p-5 shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[var(--text)]">Send a call invite</h2>
        <button type="button" onClick={onClose} aria-label="Close call invite" className="text-[var(--text-3)] hover:text-[var(--text)]">✕</button>
      </div>
      <p className="mt-1 text-sm text-[var(--text-2)]">Makes a Trailhead video call link and opens an email with it, ready to check and send.</p>

      <div className="mt-4 space-y-3">
        <div className="seg-toggle w-fit" role="radiogroup" aria-label="When">
          <button type="button" role="radio" aria-checked={when === 'now'} className={when === 'now' ? 'active' : ''} onClick={() => setWhen('now')}>Now</button>
          <button type="button" role="radio" aria-checked={when === 'later'} className={when === 'later' ? 'active' : ''} onClick={() => setWhen('later')}>Schedule</button>
        </div>

        <label className="block">
          <span className="field-label block">Title</span>
          <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </label>

        {when === 'later' ? (
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
            <label className="block">
              <span className="field-label block">Date</span>
              <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="block">
              <span className="field-label block">Time</span>
              <input type="time" step={300} className={field} value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <label className="block">
              <span className="field-label block">Length</span>
              <select className={field} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {DURATIONS.map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </label>
          </div>
        ) : calls ? (
          <label className="flex items-center gap-3 text-sm text-[var(--text)]">
            <input type="checkbox" checked={joinNow} onChange={(e) => setJoinNow(e.target.checked)} />
            Join the call myself now
          </label>
        ) : null}

        {when === 'later' ? (
          <p className="text-xs text-[var(--text-3)]">Goes in your calendar with a Join button. The email carries a calendar file they can add in one tap.</p>
        ) : null}

        {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void submit()} disabled={busy || !title.trim() || (when === 'later' && (!date || !time))}>
          {busy ? 'Making link…' : 'Write the email'}
        </button>
      </div>
    </Modal>
  )
}
