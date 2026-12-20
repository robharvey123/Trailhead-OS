'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { cancelRunRequestAction } from '@/app/(os)/agents/actions'

/**
 * Shown in place of "Queue run" while a request is waiting. Turns amber after
 * two hours: the agent has not reached its next scheduled check yet. The note
 * is plain text in a title attribute.
 */
export default function RunRequestBadge({
  requestId,
  queuedLabel,
  stale,
  note,
  schedule,
  canCancel,
}: {
  requestId: string
  /** "Queued 12 min ago", formatted on the server. */
  queuedLabel: string
  stale: boolean
  note: string | null
  schedule: string | null
  canCancel: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const tip = [note ? `Focus: ${note}` : null, schedule ? `Schedule: ${schedule}` : null].filter(Boolean).join('\n') || undefined

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span className={`status-badge whitespace-nowrap ${stale ? 'status-amber' : 'status-accent'}`} title={tip}>
        {queuedLabel}
      </span>
      {stale ? (
        <span className="text-xs text-[var(--amber-strong)]">
          waiting for the next scheduled check{schedule ? ` (${schedule})` : ''}
        </span>
      ) : null}
      {canCancel ? (
        <button
          type="button"
          className="text-xs text-[var(--text-3)] underline hover:text-[var(--text)]"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await cancelRunRequestAction(requestId)
              if (res.ok) toast.success(res.message ?? 'Cancelled')
              else toast.error(res.error)
              router.refresh()
            })
          }
        >
          Cancel
        </button>
      ) : null}
    </span>
  )
}
