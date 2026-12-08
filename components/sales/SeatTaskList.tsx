'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { addMyTask, setMyTaskStatus } from '@/app/(sales)/sales/tasks/actions'
import { TASK_STATUS_LABELS, type SeatTask } from '@/lib/sales/team-data'
import type { EngagementTaskStatus } from '@/lib/types'

const PRIORITY_TONE: Record<string, string> = { urgent: 'status-red', high: 'status-amber', normal: 'status-grey', low: 'status-grey' }
const PRIORITY_LABEL: Record<string, string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' }

function dueLabel(due: string | null, done = false) {
  if (!due) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  if (due < today && !done) return { text: `Overdue · ${new Date(due).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, late: true }
  if (due === today) return { text: 'Today', late: false }
  return { text: new Date(due).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }), late: false }
}

/** A list of tasks with a tick box and a status picker. Read-only when canEdit is false. */
export function SeatTaskList({ tasks, canEdit, showProject = true, empty }: { tasks: SeatTask[]; canEdit: boolean; showProject?: boolean; empty: string }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function setStatus(id: string, status: EngagementTaskStatus) {
    setError(null)
    startTransition(async () => {
      const res = await setMyTaskStatus(id, status)
      if (!res.ok) setError(res.error)
      router.refresh()
    })
  }

  if (tasks.length === 0) return <p className="py-4 text-sm text-[color:var(--text-3)]">{empty}</p>

  return (
    <div>
      {error ? <p className="mb-2 text-sm text-[color:var(--red-strong)]" role="alert">{error}</p> : null}
      <ul className="divide-y divide-[color:var(--border)]">
        {tasks.map((t) => {
          const due = dueLabel(t.due_date, t.status === 'done')
          const done = t.status === 'done'
          return (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
              <input
                type="checkbox"
                className="h-[18px] w-[18px] shrink-0"
                checked={done}
                disabled={!canEdit || pending}
                aria-label={done ? `Mark ${t.title} as not done` : `Mark ${t.title} as done`}
                onChange={() => setStatus(t.id, done ? 'backlog' : 'done')}
              />
              <div className="min-w-0 flex-1">
                <p className={`text-[color:var(--text)] ${done ? 'line-through opacity-60' : ''}`}>{t.title}</p>
                {showProject && t.project_name ? <p className="text-xs text-[color:var(--text-3)]">{t.project_name}</p> : null}
              </div>
              {t.priority === 'urgent' || t.priority === 'high' ? (
                <span className={`status-badge no-dot ${PRIORITY_TONE[t.priority]}`}>{PRIORITY_LABEL[t.priority]}</span>
              ) : null}
              {due ? <span className={`text-sm ${due.late && !done ? 'font-semibold text-[color:var(--red-strong)]' : 'text-[color:var(--text-3)]'}`}>{due.text}</span> : null}
              {canEdit && !done ? (
                <select
                  className="os-select w-auto py-1 text-sm"
                  value={t.status}
                  aria-label={`Status of ${t.title}`}
                  disabled={pending}
                  onChange={(e) => setStatus(t.id, e.target.value as EngagementTaskStatus)}
                >
                  {(['backlog', 'in_progress', 'review', 'done'] as EngagementTaskStatus[]).map((s) => (
                    <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>
                  ))}
                </select>
              ) : (
                <span className="status-badge no-dot status-grey">{TASK_STATUS_LABELS[t.status]}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One-line add: name, optional due date, optional project. */
export function AddSeatTask({ projects }: { projects: { id: string; name: string }[] }) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [projectId, setProjectId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const res = await addMyTask({ title, dueDate: due || null, projectId: projectId || null })
      if (!res.ok) return setError(res.error)
      setTitle('')
      setDue('')
      router.refresh()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input value={title} onChange={(e) => setTitle(e.target.value)} className="os-input min-w-[220px] flex-1" placeholder="Add a task" aria-label="Task name" />
      <input value={due} onChange={(e) => setDue(e.target.value)} type="date" className="os-input w-auto" aria-label="Due date" />
      {projects.length ? (
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="os-select w-auto" aria-label="Project">
          <option value="">No project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      ) : null}
      <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !title.trim()}>
        {pending ? 'Adding…' : 'Add'}
      </button>
      {error ? <p className="w-full text-sm text-[color:var(--red-strong)]" role="alert">{error}</p> : null}
    </form>
  )
}
