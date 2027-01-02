'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Modal from '@/components/ui/Modal'
import { queueRunAction } from '@/app/(os)/agents/actions'

const MAX_NOTE = 500

/**
 * "Queue run": records a request the agent's scheduled task picks up at its
 * next check. It never starts the agent itself. Disabled with a tooltip when
 * `disabledReason` is set (paused, retired, not an approver).
 */
export default function QueueRunButton({
  agentId,
  agentName,
  schedule,
  disabledReason,
  takesNote = true,
}: {
  agentId: string
  agentName: string
  schedule: string | null
  disabledReason: string | null
  /** False for an agent that works through a fixed queue and has nothing to do with a focus note. */
  takesNote?: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')

  function queue() {
    start(async () => {
      const res = await queueRunAction(agentId, note)
      if (res.ok) {
        toast.success(res.message ?? 'Queued')
        setOpen(false)
        setNote('')
      } else {
        toast.error(res.error)
      }
      router.refresh()
    })
  }

  return (
    <>
      <span title={disabledReason ?? undefined}>
        <button type="button" className="btn btn-secondary btn-sm whitespace-nowrap" disabled={!!disabledReason || pending} onClick={() => setOpen(true)}>
          Queue run
        </button>
      </span>
      <Modal open={open} onClose={() => setOpen(false)} title={`Queue a run for ${agentName}`} overlayClassName="p-4" panelClassName="panel w-full max-w-md">
        <form
          className="space-y-4 p-5 text-left"
          onSubmit={(e) => {
            e.preventDefault()
            queue()
          }}
        >
          <h2 className="break-words text-lg font-semibold text-[var(--text)]">Queue a run for {agentName}</h2>
          <p className="text-sm text-[var(--text-2)]">
            The agent picks this up at its next scheduled check{schedule ? ` (${schedule})` : ''}, not straight away. The request expires after 48 hours.
          </p>
          {takesNote ? (
            <label className="block">
              <span className="field-label">What should it focus on?</span>
              <textarea className="os-textarea mt-1 w-full" rows={3} maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
              <span className="mt-1 block text-right text-xs text-[var(--text-3)]">{note.length}/{MAX_NOTE}</span>
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              Queue
            </button>
          </div>
        </form>
      </Modal>
    </>
  )
}
