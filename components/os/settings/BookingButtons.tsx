'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { cancelBookingAsOwner, deleteBookingType } from '@/app/(os)/settings/booking/actions'

/** Copy the public booking link. */
export function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={async () => {
        await navigator.clipboard.writeText(url)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? 'Copied' : 'Copy link'}
    </button>
  )
}

/** Delete a meeting type, with a second press to confirm. Past bookings keep their name. */
export function DeleteTypeButton({ id }: { id: string }) {
  const router = useRouter()
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <span className="inline-flex items-center gap-2">
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
      <button
        type="button"
        className={armed ? 'btn btn-danger btn-sm' : 'btn btn-text btn-sm'}
        disabled={pending}
        onBlur={() => setArmed(false)}
        onClick={() => {
          if (!armed) return setArmed(true)
          start(async () => {
            const res = await deleteBookingType(id)
            if (res.error) setError(res.error)
            else router.refresh()
          })
        }}
      >
        {pending ? 'Deleting…' : armed ? 'Delete for good' : 'Delete'}
      </button>
    </span>
  )
}

/** Cancel a guest's booking. They are emailed and the calendar event goes. */
export function CancelBookingButton({ id }: { id: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (!open) {
    return <button type="button" className="btn btn-text btn-sm" onClick={() => setOpen(true)}>Cancel</button>
  }
  return (
    <div className="grid w-full gap-2 sm:w-auto">
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for them (optional)" maxLength={500} className="os-input" />
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-danger btn-sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await cancelBookingAsOwner(id, reason)
              if (res.error) setError(res.error)
              else router.refresh()
            })
          }
        >
          {pending ? 'Cancelling…' : 'Cancel and email them'}
        </button>
        <button type="button" className="btn btn-text btn-sm" onClick={() => setOpen(false)} disabled={pending}>Keep</button>
      </div>
    </div>
  )
}

/** A booking link to send: the address, Copy and Open. */
export function ShareLink({ label, hint, url }: { label: string; hint?: string; url: string }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[180px_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
      <div className="min-w-0">
        <div className="text-sm font-medium text-[var(--text)]">{label}</div>
        {hint ? <div className="text-xs text-[var(--text-3)]">{hint}</div> : null}
      </div>
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="os-input mono w-full min-w-0 text-xs" aria-label={`${label} link`} />
      <div className="flex gap-2">
        <CopyLink url={url} />
        <a href={url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm no-underline">Open</a>
      </div>
    </div>
  )
}
