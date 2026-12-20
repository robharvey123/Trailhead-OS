'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Modal from '@/components/ui/Modal'
import { pauseAllAction, resumeAllAction } from '@/app/(os)/agents/actions'

const MAX_REASON = 500

/**
 * Top of /agents. Normal: a red outline "Pause all agents" button. Paused: a
 * full-width red banner saying who paused, when and why, with "Resume all".
 * The reason is shown as plain text. Times arrive already formatted in
 * Europe/London from the server.
 */
export default function PauseAllBar({
  allPaused,
  pausedBy,
  pausedAt,
  reason,
  canControl,
}: {
  allPaused: boolean
  pausedBy: string
  pausedAt: string
  reason: string | null
  canControl: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState<'pause' | 'resume' | null>(null)
  const [note, setNote] = useState('')

  function run(fn: () => ReturnType<typeof resumeAllAction>) {
    start(async () => {
      const res = await fn()
      if (res.ok) {
        toast.success(res.message ?? 'Saved')
        setOpen(null)
        setNote('')
        router.refresh()
      } else {
        toast.error(res.error)
      }
    })
  }

  const noAccess = canControl ? undefined : 'Only agent approvers can pause or resume all agents'

  return (
    <>
      {allPaused ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-card border border-[var(--red-strong)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 break-words">
            <span className="font-semibold">All agents paused</span> by {pausedBy} at {pausedAt}.
            {reason ? <span className="whitespace-pre-wrap"> {reason}</span> : null}
          </div>
          <span title={noAccess} className="shrink-0">
            <button type="button" className="btn btn-primary btn-sm w-full sm:w-auto" disabled={!canControl || pending} onClick={() => setOpen('resume')}>
              Resume all
            </button>
          </span>
        </div>
      ) : (
        <div className="flex justify-end">
          <span title={noAccess}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!canControl || pending}
              onClick={() => setOpen('pause')}
            >
              Pause all agents
            </button>
          </span>
        </div>
      )}

      <Modal open={open === 'pause'} onClose={() => setOpen(null)} title="Pause all agents" overlayClassName="p-4" panelClassName="panel w-full max-w-md">
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault()
            run(() => pauseAllAction(note))
          }}
        >
          <h2 className="text-lg font-semibold text-[var(--text)]">Pause all agents?</h2>
          <p className="text-sm text-[var(--text-2)]">
            This stops every agent from starting runs or proposing actions. Runs already in progress will stop at their next check. Add a reason (optional).
          </p>
          <p className="text-xs text-[var(--text-3)]">To stop a scheduled task completely, also turn it off in Claude.</p>
          <label className="block">
            <span className="field-label">Reason (optional)</span>
            <textarea className="os-textarea mt-1 w-full" rows={3} maxLength={MAX_REASON} value={note} onChange={(e) => setNote(e.target.value)} />
            <span className="mt-1 block text-right text-xs text-[var(--text-3)]">{note.length}/{MAX_REASON}</span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-danger-solid btn-sm" disabled={pending}>
              Pause all agents
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={open === 'resume'} onClose={() => setOpen(null)} title="Resume all agents" overlayClassName="p-4" panelClassName="panel w-full max-w-md">
        <div className="space-y-4 p-5">
          <h2 className="text-lg font-semibold text-[var(--text)]">Resume all agents?</h2>
          <p className="text-sm text-[var(--text-2)]">
            Agents return to the status each had before. An agent that was paused on its own stays paused. They pick up work at their next scheduled check.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => resumeAllAction())}>
              Resume all
            </button>
          </div>
        </div>
      </Modal>
    </>
  )
}
