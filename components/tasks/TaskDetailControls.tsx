'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { assignTask, deleteTasks, moveTask, updateTask } from '@/app/(os)/my-work/actions'
import LabelPicker from '@/components/tasks/LabelPicker'
import { setTaskEstimate } from '@/app/(os)/today/actions'
import { durationLabel, ESTIMATE_CHOICES } from '@/lib/planner/settings'
import { dueLabel, londonTodayKey, reschedulePresets } from '@/lib/tasks/dates'
import {
  ENGAGEMENT_TASK_PRIORITIES,
  ENGAGEMENT_TASK_PRIORITY_LABELS,
  ENGAGEMENT_TASK_STATUSES,
  ENGAGEMENT_TASK_STATUS_LABELS,
  type EngagementTaskPriority,
  type EngagementTaskStatus,
} from '@/lib/types'

type Named = { id: string; name: string }

/**
 * The editable fields on the task page, laid out as a labelled grid (two
 * columns on a phone, four on a wide screen) with one-tap date presets and
 * label chips instead of a comma-separated box.
 */
export default function TaskDetailControls({
  taskId,
  status,
  position,
  assigneePersonId,
  priority,
  dueDate,
  estimateMinutes = null,
  labels,
  availableLabels = [],
  people,
  canDelete = false,
  afterDeleteHref = '/tasks',
}: {
  taskId: string
  status: EngagementTaskStatus
  position: number
  assigneePersonId: string | null
  priority: EngagementTaskPriority
  dueDate: string | null
  /** How long it takes, for My day. Null = the default for its priority. */
  estimateMinutes?: number | null
  labels: string[]
  availableLabels?: string[]
  people: Named[]
  /** Admins and the person who raised the task (matches the delete RLS policy). */
  canDelete?: boolean
  afterDeleteHref?: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  function remove() {
    startTransition(async () => {
      const res = await deleteTasks([taskId])
      if (res.error) { setError(res.error); setConfirmDelete(false); return }
      router.push(afterDeleteHref)
    })
  }
  const todayKey = londonTodayKey()

  function run(fn: () => Promise<{ error?: string }>) {
    startTransition(async () => {
      const res = await fn()
      if (res.error) setError(res.error)
      else { setError(''); router.refresh() }
    })
  }

  const sel = 'os-select w-full'
  const field = 'grid min-w-0 gap-1'
  const lab = 'os-label'
  return (
    <div className="card grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <label className={field}>
          <span className={lab}>Status</span>
          <select className={sel} value={status} disabled={pending} onChange={(e) => run(() => moveTask(taskId, e.target.value as EngagementTaskStatus, position))}>
            {ENGAGEMENT_TASK_STATUSES.map((s) => (<option key={s} value={s}>{ENGAGEMENT_TASK_STATUS_LABELS[s]}</option>))}
          </select>
        </label>
        <label className={field}>
          <span className={lab}>Priority</span>
          <select className={sel} value={priority} disabled={pending} onChange={(e) => run(() => updateTask(taskId, { priority: e.target.value as EngagementTaskPriority }))}>
            {ENGAGEMENT_TASK_PRIORITIES.map((p) => (<option key={p} value={p}>{ENGAGEMENT_TASK_PRIORITY_LABELS[p]}</option>))}
          </select>
        </label>
        <label className={field}>
          <span className={lab}>Assignee</span>
          <select className={sel} value={assigneePersonId ?? ''} disabled={pending} onChange={(e) => run(() => assignTask(taskId, e.target.value || null))}>
            <option value="">Unassigned</option>
            {people.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
        </label>
        <label className={field}>
          <span className={lab}>Due{dueDate ? ` · ${dueLabel(dueDate, todayKey)}` : ''}</span>
          <input type="date" className="os-input w-full min-w-0" value={dueDate ?? ''} disabled={pending} onChange={(e) => run(() => updateTask(taskId, { dueDate: e.target.value || null }))} />
        </label>
        <label className={field}>
          <span className={lab}>Takes</span>
          <select className={sel} value={estimateMinutes ?? ''} disabled={pending} onChange={(e) => run(() => setTaskEstimate(taskId, e.target.value ? Number(e.target.value) : null))}>
            <option value="">Default</option>
            {[...new Set([...ESTIMATE_CHOICES, ...(estimateMinutes ? [estimateMinutes] : [])])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={m}>{durationLabel(m)}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick due dates">
        {reschedulePresets(todayKey).map((p) => {
          const on = (p.value ?? null) === (dueDate ?? null)
          return (
            <button
              key={p.label}
              type="button"
              disabled={pending || on}
              onClick={() => run(() => updateTask(taskId, { dueDate: p.value }))}
              className={`rounded-pill border px-3 py-1.5 text-xs font-semibold ${on ? 'border-[var(--accent-strong)] bg-[var(--accent-dim)] text-[var(--accent-strong)]' : 'border-[var(--border)] text-[var(--text-2)] hover:border-[var(--border-light)]'}`}
            >
              {p.label}
            </button>
          )
        })}
      </div>

      <div className={field}>
        <span className={lab}>Labels</span>
        <LabelPicker
          available={availableLabels}
          selected={labels}
          onChange={(next) => run(() => updateTask(taskId, { labels: next }))}
        />
      </div>

      {error ? <p role="alert" className="m-0 text-xs text-[var(--red)]">{error}</p> : null}

      {canDelete ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
          {confirmDelete ? (
            <>
              <span className="mr-auto text-xs text-[var(--text-2)]">Delete this task for good? Comments go with it.</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => setConfirmDelete(false)}>Keep</button>
              <button type="button" className="btn btn-danger-solid btn-sm" disabled={pending} onClick={remove}>{pending ? 'Deleting…' : 'Delete'}</button>
            </>
          ) : (
            <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => setConfirmDelete(true)}>Delete task</button>
          )}
        </div>
      ) : null}
    </div>
  )
}
