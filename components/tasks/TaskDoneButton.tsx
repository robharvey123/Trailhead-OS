'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { bulkUpdateTasks } from '@/app/(os)/my-work/actions'
import type { EngagementTaskStatus } from '@/lib/types'

/** The task page's main action: Mark done, or Reopen once it's done. */
export default function TaskDoneButton({ taskId, status }: { taskId: string; status: EngagementTaskStatus }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const done = status === 'done' || status === 'cancelled'

  function run(next: EngagementTaskStatus, message: string, undo: EngagementTaskStatus) {
    startTransition(async () => {
      const res = await bulkUpdateTasks([taskId], { status: next })
      if (res.error) { toast.error(res.error); return }
      toast.success(message, {
        action: {
          label: 'Undo',
          onClick: async () => {
            await bulkUpdateTasks([taskId], { status: undo })
            router.refresh()
          },
        },
      })
      router.refresh()
    })
  }

  return done ? (
    <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run('backlog', 'Reopened', status)}>
      {pending ? 'Saving…' : 'Reopen'}
    </button>
  ) : (
    <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run('done', 'Marked done', status)}>
      {pending ? 'Saving…' : '✓ Mark done'}
    </button>
  )
}
