'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import BookHeader from '@/components/booking/BookHeader'
import { cancelAction } from '@/app/(book)/book/actions'
import type { BookingBrand } from '@/lib/booking/types'

const UK = 'Europe/London'
const ukWhen = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const ukTime = new Intl.DateTimeFormat('en-GB', { timeZone: UK, hour: '2-digit', minute: '2-digit' })

export default function ManageBooking({
  token,
  hostName,
  brand,
  booking,
  rescheduleHref,
}: {
  token: string
  hostName: string
  brand: BookingBrand
  booking: {
    typeName: string
    start: string
    end: string
    status: 'confirmed' | 'cancelled'
    cancelledBy: 'guest' | 'owner' | null
    where: string
    joinUrl: string | null
    guestName: string
    past: boolean
  }
  rescheduleHref: string | null
}) {
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(booking.status === 'cancelled')
  const [pending, start] = useTransition()

  function cancel() {
    setError(null)
    start(async () => {
      const res = await cancelAction(token, reason)
      if (res.error) setError(res.error)
      else setCancelled(true)
    })
  }

  const when = `${ukWhen.format(new Date(booking.start))} to ${ukTime.format(new Date(booking.end))} UK time`
  const live = !cancelled && !booking.past

  return (
    <main className="mx-auto grid w-full max-w-[600px] gap-6 px-4 py-10 sm:py-16">
      <BookHeader name={hostName} brand={brand} />
      <div className="os-card grid gap-5 p-6">
        <div className="grid gap-1">
          <span className="os-label">{cancelled ? 'Cancelled' : booking.past ? 'Past call' : 'Your call'}</span>
          <h2 className={`m-0 text-lg font-semibold ${cancelled ? 'text-[var(--text-3)] line-through' : 'text-[var(--text)]'}`}>{booking.typeName}</h2>
          <p className="m-0 text-sm text-[var(--text-2)]">{when}</p>
          <p className="m-0 text-sm text-[var(--text-2)]">{booking.where}</p>
          {live && booking.joinUrl ? (
            <a href={booking.joinUrl} className="text-sm break-all text-[var(--accent-strong)]">{booking.joinUrl}</a>
          ) : null}
        </div>

        {cancelled ? (
          <p className="m-0 text-sm text-[var(--text-2)]">
            {booking.cancelledBy === 'owner' ? `${hostName} cancelled this call.` : 'This call is cancelled.'} Nothing more to do.
          </p>
        ) : live ? (
          cancelling ? (
            <div className="grid gap-3">
              <label className="grid gap-1">
                <span className="os-label">Reason (optional)</span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="os-textarea" />
              </label>
              {error ? <p role="alert" className="m-0 text-sm text-[var(--red-strong)]">{error}</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-danger" disabled={pending} onClick={cancel}>{pending ? 'Cancelling…' : 'Cancel the call'}</button>
                <button type="button" className="btn btn-text" disabled={pending} onClick={() => setCancelling(false)}>Keep it</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {rescheduleHref ? <Link href={rescheduleHref} className="btn btn-primary no-underline">Pick another time</Link> : null}
              <button type="button" className="btn btn-secondary" onClick={() => setCancelling(true)}>Cancel</button>
            </div>
          )
        ) : null}
      </div>
      <p className="m-0 text-xs text-[var(--text-3)]">Booked by {booking.guestName}. Keep this link to yourself: anyone with it can change the booking.</p>
    </main>
  )
}
