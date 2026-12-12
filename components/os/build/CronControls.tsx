'use client'

import { useState } from 'react'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import { ResultLine, useBuildAction, type BuildActionResult } from './useBuildAction'

export default function CronControls({
  job,
  paused,
  setPaused,
  runNow,
}: {
  job: string
  paused: boolean
  setPaused: (job: string, paused: boolean) => Promise<BuildActionResult>
  runNow: (job: string) => Promise<BuildActionResult>
}) {
  const [confirmPause, setConfirmPause] = useState(false)
  const { pending, result, run } = useBuildAction()
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {paused ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => setPaused(job, false))}>
            Resume
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => runNow(job))}>
              {pending ? 'Running...' : 'Run now'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => setConfirmPause(true)}>
              Pause
            </button>
          </>
        )}
      </div>
      <ResultLine result={result} />
      <ConfirmDialog
        open={confirmPause}
        onOpenChange={setConfirmPause}
        title={`Pause ${job}?`}
        description="It skips every scheduled run until you resume it, and the daily health check stops flagging it. Nothing else changes."
        confirmLabel="Pause"
        variant="warning"
        loading={pending}
        onConfirm={() => run(() => setPaused(job, true), () => setConfirmPause(false))}
      />
    </div>
  )
}
