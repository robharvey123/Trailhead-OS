'use client'

import { useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { bulkUpdateTasks, createTask } from '@/app/(os)/my-work/actions'
import { dueLabel, londonTodayKey } from '@/lib/tasks/dates'
import { compareTasks, isOpen } from '@/lib/tasks/grouping'
import { parseQuickAdd } from '@/lib/tasks/quick-add'
import { ReminderChip, SnoozeButton } from '@/components/os/crm/Reminders'
import {
  ENGAGEMENT_TASK_PRIORITY_LABELS,
  type EngagementTaskStatus,
  type EngagementTaskWithRelations,
} from '@/lib/types'

type Task = EngagementTaskWithRelations

/**
 * The Tasks section on an account or contact page. Same table, same tick and
 * shorthand as /tasks (fri, !high, @fran), so a task added here also shows on
 * the main list and the dashboard.
 */
export default function LinkedTasks({
  tasks,
  accountId,
  contactId,
  people = [],
  placeholder = 'Add a task, e.g. Send proposal fri !high',
}: {
  tasks: Task[]
  accountId?: string
  contactId?: string
  people?: { id: string; name: string }[]
  placeholder?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const todayKey = londonTodayKey()
  const [text, setText] = useState('')
  const [pending, startTransition] = useTransition()
  const [showDone, setShowDone] = useState(false)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  const parsed = useMemo(() => parseQuickAdd(text, { todayKey, people }), [text, todayKey, people])
  const open = useMemo(() => tasks.filter((t) => isOpen(t) && !hidden.has(t.id)).sort(compareTasks), [tasks, hidden])
  const done = useMemo(() => tasks.filter((t) => t.status === 'done'), [tasks])

  function add(e: React.FormEvent) {
    e.preventDefault()
    if (!parsed.title) return
    startTransition(async () => {
      const res = await createTask({
        title: parsed.title,
        dueDate: parsed.dueDate,
        priority: parsed.priority ?? 'normal',
        assigneePersonId: parsed.assigneePersonId,
        accountId: accountId ?? null,
        contactId: contactId ?? null,
      })
      if (res.error) { toast.error(res.error); return }
      setText('')
      router.refresh()
    })
  }

  async function setStatus(task: Task, status: EngagementTaskStatus, undo: EngagementTaskStatus) {
    if (status === 'done') setHidden((h) => new Set(h).add(task.id))
    const res = await bulkUpdateTasks([task.id], { status })
    if (res.error) {
      setHidden((h) => { const n = new Set(h); n.delete(task.id); return n })
      toast.error(res.error)
      return
    }
    toast.success(status === 'done' ? `Done: ${task.title}` : `Reopened: ${task.title}`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          setHidden((h) => { const n = new Set(h); n.delete(task.id); return n })
          await bulkUpdateTasks([task.id], { status: undo })
          router.refresh()
        },
      },
    })
    router.refresh()
  }

  const href = (id: string) => `/my-work/${id}?from=${encodeURIComponent(pathname)}`

  function row(t: Task) {
    const isDone = t.status === 'done'
    const late = !isDone && t.due_date && t.due_date < todayKey
    return (
      <li key={t.id} className="flex items-start gap-3 py-2.5">
        <button
          type="button"
          onClick={() => void setStatus(t, isDone ? 'backlog' : 'done', t.status)}
          aria-label={isDone ? `Reopen ${t.title}` : `Mark ${t.title} done`}
          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
            isDone
              ? 'border-[var(--green)] bg-[var(--green)] text-white'
              : t.priority === 'urgent'
                ? 'border-[var(--red)] hover:bg-[var(--green-dim)]'
                : t.priority === 'high'
                  ? 'border-[var(--amber)] hover:bg-[var(--green-dim)]'
                  : 'border-[var(--border-light)] hover:border-[var(--green)] hover:bg-[var(--green-dim)]'
          }`}
        >
          {isDone ? (
            <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          ) : null}
        </button>
        <div className="min-w-0 flex-1">
          <Link
            href={href(t.id)}
            className={`text-sm font-medium text-[var(--text)] no-underline [overflow-wrap:anywhere] hover:text-[var(--accent-strong)] ${isDone ? 'line-through opacity-60' : ''}`}
          >
            {t.title}
          </Link>
          <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-[var(--text-3)]">
            {t.project?.name ? <span>{t.project.name}</span> : null}
            {t.assignee?.full_name ? <span>{t.assignee.full_name}</span> : null}
            {!isDone && (t.priority === 'urgent' || t.priority === 'high') ? (
              <span className={`tag-chip ${t.priority === 'urgent' ? 'red' : 'amber'}`}>{ENGAGEMENT_TASK_PRIORITY_LABELS[t.priority]}</span>
            ) : null}
          </div>
        </div>
        {t.remind_at && !isDone ? (
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <ReminderChip remindAt={t.remind_at} />
            <SnoozeButton taskId={t.id} remindAt={t.remind_at} />
          </div>
        ) : t.due_date ? (
          <span className={`shrink-0 whitespace-nowrap text-xs font-semibold ${late ? 'text-[var(--red-strong)]' : 'text-[var(--text-2)]'}`}>
            {dueLabel(t.due_date, todayKey)}
          </span>
        ) : null}
      </li>
    )
  }

  return (
    <div>
      <form onSubmit={add} className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="os-input min-w-0 flex-1 px-3.5 py-2 text-sm"
            placeholder={placeholder}
            aria-label="Add a task"
            enterKeyHint="done"
            disabled={pending}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !parsed.title}>
            {pending ? 'Adding…' : 'Add'}
          </button>
        </div>
        {parsed.tokens.length ? (
          <div className="flex flex-wrap gap-1.5" aria-live="polite">
            {parsed.tokens.map((t) => (
              <span key={`${t.kind}-${t.value}`} className={`tag-chip ${t.kind === 'due' ? 'accent' : 'grey'}`}>
                {t.kind === 'due' ? `Due ${t.label}` : t.kind === 'assignee' ? `For ${t.label}` : t.label}
              </span>
            ))}
          </div>
        ) : null}
      </form>

      {open.length ? (
        <ul className="m-0 mt-2 list-none divide-y divide-[var(--border)] p-0">{open.map(row)}</ul>
      ) : (
        <p className="mt-3 text-sm text-[var(--text-3)]">No open tasks.</p>
      )}

      {done.length ? (
        <div className="mt-2 border-t border-[var(--border)] pt-2">
          <button
            type="button"
            className="text-xs font-semibold text-[var(--text-3)] hover:text-[var(--text)]"
            aria-expanded={showDone}
            onClick={() => setShowDone((s) => !s)}
          >
            {showDone ? 'Hide' : 'Show'} {done.length} done in the last 30 days
          </button>
          {showDone ? <ul className="m-0 mt-1 list-none divide-y divide-[var(--border)] p-0">{done.map(row)}</ul> : null}
        </div>
      ) : null}
    </div>
  )
}
