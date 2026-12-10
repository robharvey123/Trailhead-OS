'use client'

import { useState, useTransition } from 'react'
import { addCallToEvent } from '@/app/(os)/calls/actions'

/** Gives a calendar event a Trailhead video call and puts the link in the invite. */
export default function AddCallButton({
  eventId,
  onAdded,
}: {
  eventId: string
  onAdded: (roomId: string, url: string) => void
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="btn btn-ghost"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError('')
            const res = await addCallToEvent(eventId)
            if (res.error !== undefined) setError(res.error)
            else onAdded(res.id, res.url)
          })
        }
      >
        {pending ? 'Adding…' : '📹 Add video call'}
      </button>
      {error ? <span className="text-xs text-[color:var(--red-strong)]">{error}</span> : null}
    </span>
  )
}
