'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import Board from '@/components/kanban/Board'
import TaskForm from '@/components/tasks/TaskForm'
import PageHeader from '@/components/ui/PageHeader'
import { bulkUpdateTasks, createTask, deleteTasks, type BulkTaskPatch } from '@/app/(os)/my-work/actions'
import { addDays, dueLabel, reschedulePresets } from '@/lib/tasks/dates'
import {
  bucketOf,
  firstNameKey,
  groupByBucket,
  isMyMove,
  isOpen,
  isWaitingOnOthers,
  waitingLabel,
  waitingOn,
} from '@/lib/tasks/grouping'
import { parseQuickAdd, type QuickAddProject } from '@/lib/tasks/quick-add'
import {
  ENGAGEMENT_TASK_PRIORITIES,
  ENGAGEMENT_TASK_PRIORITY_LABELS,
  ENGAGEMENT_TASK_STATUS_LABELS,
  type EngagementTaskPriority,
  type EngagementTaskStatus,
  type EngagementTaskWithRelations,
} from '@/lib/types'

type Named = { id: string; name: string }
type Task = EngagementTaskWithRelations

const SCOPES = [
  { key: 'mine', label: 'Mine' },
  { key: 'delegated', label: 'Delegated' },
  { key: 'all', label: 'Everything' },
] as const
type ScopeKey = (typeof SCOPES)[number]['key']

const FILTERS = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'week', label: 'Due in 7 days' },
  { key: 'high', label: 'High and urgent' },
  { key: 'mymove', label: 'Your move' },
  { key: 'waiting', label: 'Waiting on others' },
  { key: 'nodate', label: 'No date' },
] as const
type FilterKey = (typeof FILTERS)[number]['key']

// ── View preference (list or board), kept in localStorage ────────────────────
type ViewMode = 'list' | 'board'
const VIEW_STORAGE_KEY = 'tasks:view'
const viewListeners = new Set<() => void>()
function subscribeView(cb: () => void) {
  viewListeners.add(cb)
  window.addEventListener('storage', cb)
  return () => { viewListeners.delete(cb); window.removeEventListener('storage', cb) }
}
const getViewSnapshot = (): ViewMode => (localStorage.getItem(VIEW_STORAGE_KEY) === 'board' ? 'board' : 'list')
const getViewServerSnapshot = (): ViewMode => 'list'
function setStoredView(v: ViewMode) {
  localStorage.setItem(VIEW_STORAGE_KEY, v)
  viewListeners.forEach((cb) => cb())
}

function initials(name: string | null | undefined): string {
  return (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('')
}

const PRIORITY_RING: Record<EngagementTaskPriority, string> = {
  urgent: 'border-[var(--red)]',
  high: 'border-[var(--amber)]',
  normal: 'border-[var(--border-light)]',
  low: 'border-[var(--border-light)]',
}

// ── Small popover menu, closes on outside click or Escape ────────────────────
function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent | TouchEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])
  return ref
}

/** Trigger plus menu in one dismiss boundary, so tapping the trigger again toggles cleanly. */
function Popover({
  open,
  onClose,
  trigger,
  children,
  anchor = 'relative',
}: {
  open: boolean
  onClose: () => void
  trigger: React.ReactNode
  children: React.ReactNode
  /** 'static' anchors the menu to the nearest positioned parent instead (the bulk bar). */
  anchor?: 'relative' | 'static'
}) {
  const ref = useDismiss(open, onClose)
  return (
    <div ref={ref} className={anchor}>
      {trigger}
      {open ? children : null}
    </div>
  )
}

const menuCls =
  'absolute right-0 z-30 mt-1 w-56 rounded-card border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-lg)]'
const menuItemCls =
  'flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-[13px] text-[var(--text)] hover:bg-[var(--surface-2)]'
const menuHeadCls = 'px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-3)]'

function DateMenu({
  todayKey,
  value,
  onPick,
  up,
}: {
  todayKey: string
  value: string | null
  onPick: (v: string | null) => void
  /** Open upwards (bulk bar at the bottom of the screen). */
  up?: boolean
}) {
  return (
    <div className={`${menuCls} ${up ? 'bottom-full mb-1' : 'top-full mt-1'}`} role="menu">
      {reschedulePresets(todayKey).map((p) => (
        <button key={p.label} type="button" role="menuitem" className={menuItemCls} onClick={() => onPick(p.value)}>
          <span>{p.label}</span>
          <span className="text-xs text-[var(--text-3)]">
            {p.value && p.label !== 'Today' && p.label !== 'Tomorrow'
              ? new Date(`${p.value}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
              : ''}
          </span>
        </button>
      ))}
      <label className="mt-1 block border-t border-[var(--border)] px-2.5 pt-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-3)]">Pick a date</span>
        <input
          type="date"
          className="os-input mt-1 w-full"
          defaultValue={value ?? ''}
          onChange={(e) => { if (e.target.value) onPick(e.target.value) }}
        />
      </label>
    </div>
  )
}

function MoreMenu({
  task,
  people,
  onPatch,
  onDelete,
}: {
  task: Task
  people: Named[]
  onPatch: (patch: BulkTaskPatch, message: string) => void
  onDelete: () => void
}) {
  const [waitName, setWaitName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const waiting = task.labels.filter((l) => l.toLowerCase().startsWith('waiting-'))
  const open = isOpen(task)
  const deleteBlock = confirmDelete ? (
    <div className="grid gap-1.5 border-t border-[var(--border)] px-1.5 pb-1 pt-2">
      <p className="m-0 px-1 text-[12px] text-[var(--text-2)]">Delete this task for good? Comments go with it.</p>
      <div className="flex gap-1.5">
        <button type="button" className="btn btn-danger-solid btn-sm flex-1" onClick={onDelete}>Delete</button>
        <button type="button" className="btn btn-secondary btn-sm flex-1" onClick={() => setConfirmDelete(false)}>Keep</button>
      </div>
    </div>
  ) : (
    <button type="button" role="menuitem" className={`${menuItemCls} text-[var(--red-strong)]!`} onClick={() => setConfirmDelete(true)}>
      Delete task
    </button>
  )
  if (!open) {
    return (
      <div className={`${menuCls} top-full mt-1 w-64`} role="menu">
        {deleteBlock}
      </div>
    )
  }
  return (
    <div className={`${menuCls} top-full mt-1 w-64`} role="menu">
      {task.status === 'backlog' ? (
        <button type="button" role="menuitem" className={menuItemCls} onClick={() => onPatch({ status: 'in_progress' }, 'Started')}>
          Start (In progress)
        </button>
      ) : task.status === 'in_progress' || task.status === 'review' ? (
        <button type="button" role="menuitem" className={menuItemCls} onClick={() => onPatch({ status: 'backlog' }, 'Moved back to Backlog')}>
          Move back to Backlog
        </button>
      ) : null}
      <p className={menuHeadCls}>Priority</p>
      <div className="grid grid-cols-4 gap-1 px-1.5 pb-1">
        {ENGAGEMENT_TASK_PRIORITIES.map((p) => (
          <button
            key={p}
            type="button"
            className={`rounded-control px-1 py-1.5 text-[12px] font-semibold ${task.priority === p ? 'bg-[var(--accent-dim)] text-[var(--accent-strong)]' : 'text-[var(--text-2)] hover:bg-[var(--surface-2)]'}`}
            onClick={() => onPatch({ priority: p }, `Priority set to ${ENGAGEMENT_TASK_PRIORITY_LABELS[p]}`)}
          >
            {ENGAGEMENT_TASK_PRIORITY_LABELS[p]}
          </button>
        ))}
      </div>
      <p className={menuHeadCls}>Waiting on</p>
      {waiting.length ? (
        <button type="button" role="menuitem" className={menuItemCls} onClick={() => onPatch({ removeLabels: waiting }, 'No longer waiting')}>
          Clear: {waitingOn(task.labels).join(', ')}
        </button>
      ) : null}
      <form
        className="flex gap-1.5 px-1.5 pb-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!waitName.trim()) return
          onPatch({ addLabels: [waitingLabel(waitName)] }, `Waiting on ${waitName.trim()}`)
        }}
      >
        <input
          className="os-input min-w-0 flex-1 py-1.5 text-[13px]"
          placeholder="Name, e.g. Lee"
          value={waitName}
          onChange={(e) => setWaitName(e.target.value)}
          aria-label="Waiting on who"
        />
        <button type="submit" className="btn btn-secondary btn-sm">Set</button>
      </form>
      {people.length ? (
        <>
          <p className={menuHeadCls}>Assign to</p>
          {people.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitem"
              className={menuItemCls}
              onClick={() => onPatch({ assigneePersonId: p.id }, `Assigned to ${p.name}`)}
            >
              <span>{p.name}</span>
              {task.assignee_person_id === p.id ? <span aria-hidden="true">✓</span> : null}
            </button>
          ))}
          {task.assignee_person_id ? (
            <button type="button" role="menuitem" className={menuItemCls} onClick={() => onPatch({ assigneePersonId: null }, 'Unassigned')}>
              Unassign
            </button>
          ) : null}
        </>
      ) : null}
      {deleteBlock}
    </div>
  )
}

// ── One row ──────────────────────────────────────────────────────────────────
function TaskRow({
  task,
  todayKey,
  me,
  people,
  selecting,
  selected,
  href,
  onToggleSelect,
  onComplete,
  onReopen,
  onPatch,
  onDelete,
}: {
  task: Task
  todayKey: string
  me: { personId: string; firstName: string }
  people: Named[]
  selecting: boolean
  selected: boolean
  href: string
  onToggleSelect: () => void
  onComplete: () => void
  onReopen: () => void
  onPatch: (patch: BulkTaskPatch, message: string) => void
  onDelete: () => void
}) {
  const [menu, setMenu] = useState<'date' | 'more' | null>(null)
  const close = useCallback(() => setMenu(null), [])
  const done = !isOpen(task)
  const bucket = bucketOf(task.due_date, todayKey)
  const waits = waitingOn(task.labels)
  const where = task.project?.name ?? task.engagement?.name ?? null
  const assignedToOther = task.assignee && task.assignee.id !== me.personId

  const dueTone = done
    ? 'text-[var(--text-3)]'
    : bucket === 'overdue'
      ? 'bg-[var(--red-dim)] text-[var(--red-strong)]'
      : bucket === 'today'
        ? 'bg-[var(--accent-dim)] text-[var(--accent-strong)]'
        : 'text-[var(--text-2)]'

  return (
    <li className={`group relative flex items-start gap-3 px-4 py-3 sm:px-5 ${selected ? 'bg-[var(--accent-dim)]' : ''}`}>
      {selecting ? (
        <input
          type="checkbox"
          className="mt-1 h-[18px] w-[18px] shrink-0 scale-125 accent-[var(--blue-ink)]"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={`Select ${task.title}`}
        />
      ) : (
        <button
          type="button"
          onClick={done ? onReopen : onComplete}
          aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
          className={`mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 transition ${
            done
              ? 'border-[var(--green)] bg-[var(--green)] text-white'
              : `${PRIORITY_RING[task.priority]} hover:border-[var(--green)] hover:bg-[var(--green-dim)]`
          }`}
        >
          {done ? (
            <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          ) : null}
        </button>
      )}

      <div className="min-w-0 flex-1">
        <Link
          href={href}
          className={`block text-[15px] font-medium leading-snug text-[var(--text)] no-underline [overflow-wrap:anywhere] hover:text-[var(--accent-strong)] ${done ? 'line-through opacity-60' : ''}`}
        >
          {task.title}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-3)]">
          {where ? <span className="max-w-[16rem] truncate">{where}</span> : null}
          {task.status === 'in_progress' || task.status === 'review' ? (
            <span className="tag-chip accent">{ENGAGEMENT_TASK_STATUS_LABELS[task.status]}</span>
          ) : null}
          {!done && (task.priority === 'urgent' || task.priority === 'high') ? (
            <span className={`tag-chip ${task.priority === 'urgent' ? 'red' : 'amber'}`}>{ENGAGEMENT_TASK_PRIORITY_LABELS[task.priority]}</span>
          ) : null}
          {waits.map((w) =>
            w.toLowerCase() === me.firstName ? (
              <span key={w} className="tag-chip green">Your move</span>
            ) : (
              <span key={w} className="tag-chip grey">Waiting on {w}</span>
            )
          )}
          {assignedToOther ? (
            <span
              className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--surface-3)] px-1 text-[10px] font-bold text-[var(--text-2)]"
              title={`Assigned to ${task.assignee?.full_name}`}
            >
              {initials(task.assignee?.full_name)}
            </span>
          ) : null}
        </div>
      </div>

      {!selecting ? (
        <div className="flex shrink-0 items-center gap-1">
          <Popover
            open={menu === 'date'}
            onClose={close}
            trigger={
              <button
                type="button"
                disabled={done}
                onClick={() => setMenu(menu === 'date' ? null : 'date')}
                aria-label={task.due_date ? `Due ${dueLabel(task.due_date, todayKey)}. Change date` : 'Add a due date'}
                aria-haspopup="menu"
                aria-expanded={menu === 'date'}
                className={`whitespace-nowrap rounded-pill px-2 py-1 text-xs font-semibold ${dueTone} ${task.due_date ? '' : 'text-[var(--text-3)] opacity-70 group-hover:opacity-100'} hover:ring-1 hover:ring-[var(--border-light)]`}
              >
                {task.due_date ? dueLabel(task.due_date, todayKey) : '+ Date'}
              </button>
            }
          >
            <DateMenu
              todayKey={todayKey}
              value={task.due_date}
              onPick={(v) => {
                close()
                onPatch({ dueDate: v }, v ? `Moved to ${dueLabel(v, todayKey)}` : 'Date cleared')
              }}
            />
          </Popover>
          {(
            <Popover
              open={menu === 'more'}
              onClose={close}
              trigger={
                <button
                  type="button"
                  onClick={() => setMenu(menu === 'more' ? null : 'more')}
                  aria-label={`More for ${task.title}`}
                  aria-haspopup="menu"
                  aria-expanded={menu === 'more'}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true"><circle cx="3" cy="8" r="1.4" fill="currentColor" /><circle cx="8" cy="8" r="1.4" fill="currentColor" /><circle cx="13" cy="8" r="1.4" fill="currentColor" /></svg>
                </button>
              }
            >
              <MoreMenu
                task={task}
                people={people}
                onPatch={(patch, message) => {
                  close()
                  onPatch(patch, message)
                }}
                onDelete={() => {
                  close()
                  onDelete()
                }}
              />
            </Popover>
          )}
        </div>
      ) : null}
    </li>
  )
}

// ── Bulk bar ─────────────────────────────────────────────────────────────────
function BulkBar({
  count,
  todayKey,
  people,
  onApply,
  onDelete,
  onClear,
}: {
  count: number
  todayKey: string
  people: Named[]
  onApply: (patch: BulkTaskPatch, message: string) => void
  onDelete: () => void
  onClear: () => void
}) {
  type BulkMenu = 'date' | 'priority' | 'assign' | 'delete'
  const [menu, setMenu] = useState<BulkMenu | null>(null)
  const close = useCallback(() => setMenu(null), [])
  const up = 'bottom-full mb-1'
  const pick = (m: BulkMenu) => setMenu(menu === m ? null : m)
  return (
    <div className="sticky bottom-3 z-20 mx-auto mt-4 flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-card border border-[var(--border)] bg-[var(--navy)] px-3 py-2.5 text-white shadow-[var(--shadow-lg)]">
      <span className="mr-auto text-sm font-semibold">{count} selected</span>
      <button type="button" className="btn btn-primary btn-sm" disabled={!count} onClick={() => onApply({ status: 'done' }, `${count} done`)}>
        Done
      </button>
      <Popover
        anchor="static"
        open={menu === 'date'}
        onClose={close}
        trigger={<button type="button" className="btn btn-secondary btn-sm" disabled={!count} aria-expanded={menu === 'date'} onClick={() => pick('date')}>Date</button>}
      >
        <DateMenu
          todayKey={todayKey}
          value={null}
          up
          onPick={(v) => { close(); onApply({ dueDate: v }, v ? `${count} moved to ${dueLabel(v, todayKey)}` : `${count} dates cleared`) }}
        />
      </Popover>
      <Popover
        anchor="static"
        open={menu === 'priority'}
        onClose={close}
        trigger={<button type="button" className="btn btn-secondary btn-sm" disabled={!count} aria-expanded={menu === 'priority'} onClick={() => pick('priority')}>Priority</button>}
      >
        <div className={`${menuCls} ${up} w-40`} role="menu">
          {ENGAGEMENT_TASK_PRIORITIES.map((p) => (
            <button key={p} type="button" role="menuitem" className={menuItemCls} onClick={() => { close(); onApply({ priority: p }, `${count} set to ${ENGAGEMENT_TASK_PRIORITY_LABELS[p]}`) }}>
              {ENGAGEMENT_TASK_PRIORITY_LABELS[p]}
            </button>
          ))}
        </div>
      </Popover>
      {people.length ? (
        <Popover
          anchor="static"
          open={menu === 'assign'}
          onClose={close}
          trigger={<button type="button" className="btn btn-secondary btn-sm" disabled={!count} aria-expanded={menu === 'assign'} onClick={() => pick('assign')}>Assign</button>}
        >
          <div className={`${menuCls} ${up}`} role="menu">
            {people.map((p) => (
              <button key={p.id} type="button" role="menuitem" className={menuItemCls} onClick={() => { close(); onApply({ assigneePersonId: p.id }, `${count} assigned to ${p.name}`) }}>
                {p.name}
              </button>
            ))}
            <button type="button" role="menuitem" className={menuItemCls} onClick={() => { close(); onApply({ assigneePersonId: null }, `${count} unassigned`) }}>
              Unassign
            </button>
          </div>
        </Popover>
      ) : null}
      <Popover
        anchor="static"
        open={menu === 'delete'}
        onClose={close}
        trigger={<button type="button" className="btn btn-danger btn-sm" disabled={!count} aria-expanded={menu === 'delete'} onClick={() => pick('delete')}>Delete</button>}
      >
        <div className={`${menuCls} ${up} right-0 w-64 p-2`} role="dialog" aria-label="Confirm delete">
          <p className="m-0 mb-2 text-[13px] text-[var(--text)]">
            Delete {count} {count === 1 ? 'task' : 'tasks'} for good? Comments go with them. This can&apos;t be undone.
          </p>
          <div className="flex gap-1.5">
            <button type="button" className="btn btn-danger-solid btn-sm flex-1" onClick={() => { close(); onDelete() }}>Delete {count}</button>
            <button type="button" className="btn btn-secondary btn-sm flex-1" onClick={close}>Keep</button>
          </div>
        </div>
      </Popover>
      <button type="button" className="btn btn-text btn-sm text-white! hover:bg-white/10!" onClick={onClear}>Cancel</button>
    </div>
  )
}

// ── Quick add ────────────────────────────────────────────────────────────────
function QuickAdd({
  todayKey,
  people,
  projects,
  engagements,
  defaultAssigneeId,
  onAdded,
  inputRef,
}: {
  todayKey: string
  people: Named[]
  projects: QuickAddProject[]
  engagements: Named[]
  defaultAssigneeId: string | null
  onAdded: (task: Task) => void
  inputRef: React.RefObject<HTMLInputElement | null>
}) {
  const [text, setText] = useState('')
  const [help, setHelp] = useState(false)
  const [pending, startTransition] = useTransition()
  const parsed = useMemo(
    () => parseQuickAdd(text, { todayKey, people, projects, engagements }),
    [text, todayKey, people, projects, engagements]
  )

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!parsed.title) return
    startTransition(async () => {
      const res = await createTask({
        title: parsed.title,
        dueDate: parsed.dueDate,
        priority: parsed.priority ?? 'normal',
        assigneePersonId: parsed.assigneePersonId ?? defaultAssigneeId,
        projectId: parsed.projectId,
        engagementId: parsed.engagementId,
        estimateMinutes: parsed.estimateMinutes,
      })
      if (res.error || !res.task) {
        toast.error(res.error ?? 'Could not add the task')
        return
      }
      const project = projects.find((p) => p.id === parsed.projectId)
      const engagement = engagements.find((en) => en.id === parsed.engagementId)
      const assignee = people.find((p) => p.id === (parsed.assigneePersonId ?? defaultAssigneeId))
      onAdded({
        ...res.task,
        project: project ? { id: project.id, name: project.name } : null,
        engagement: engagement ? { id: engagement.id, name: engagement.name } : null,
        assignee: assignee ? { id: assignee.id, full_name: assignee.name } : null,
      })
      setText('')
      toast.success(`Added: ${res.task.title}`)
    })
  }

  return (
    <form onSubmit={submit} className="border-b border-[var(--border)] px-4 py-3 sm:px-5">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 border-dashed border-[var(--border-light)] text-[var(--text-3)]">+</span>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)]"
          placeholder="Add a task, e.g. Chase Ash fri !high #qola"
          aria-label="Add a task"
          enterKeyHint="done"
          disabled={pending}
        />
        <button
          type="button"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-[var(--text-3)] hover:bg-[var(--surface-2)]"
          aria-label="Quick add shorthand"
          aria-expanded={help}
          onClick={() => setHelp((h) => !h)}
        >
          ?
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !parsed.title}>
          {pending ? 'Adding…' : 'Add'}
        </button>
      </div>
      {parsed.tokens.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[30px]" aria-live="polite">
          {parsed.tokens.map((t) => (
            <span key={`${t.kind}-${t.value}`} className={`tag-chip ${t.kind === 'due' ? 'accent' : t.kind === 'priority' ? (t.value === 'urgent' ? 'red' : t.value === 'high' ? 'amber' : 'grey') : 'grey'}`}>
              {t.kind === 'due' ? `Due ${t.label}` : t.kind === 'assignee' ? `For ${t.label}` : t.kind === 'estimate' ? `Takes ${t.label}` : t.label}
            </span>
          ))}
        </div>
      ) : null}
      {help ? (
        <div className="mt-2 grid gap-1 pl-[30px] text-xs text-[var(--text-2)] sm:grid-cols-2">
          <p className="m-0"><b>Date</b> at the end: today, tomorrow, fri, next week, in 3 days, 15/12, 20 jan</p>
          <p className="m-0"><b>Or anywhere</b> after by, on or due: &ldquo;send deck by thu to Steve&rdquo;</p>
          <p className="m-0"><b>Priority</b>: !urgent, !high, !low (or !u !h !l)</p>
          <p className="m-0"><b>Project</b>: #qola, #addshutters. <b>Person</b>: @fran, @freddie</p>
          <p className="m-0"><b>Time it takes</b>: ~30m, ~1h, ~1h30 (used by My day)</p>
        </div>
      ) : null}
    </form>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function TasksClient({
  tasks,
  todayKey,
  me,
  people,
  projects,
  engagements,
}: {
  tasks: Task[]
  todayKey: string
  me: { personId: string; fullName: string; ownsUnassigned: boolean }
  people: Named[]
  projects: QuickAddProject[]
  engagements: Named[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const myFirstName = firstNameKey(me.fullName)

  // Local copy for instant feedback; the server copy replaces it on refresh.
  // (Reset during render when the prop changes, React's pattern for derived state.)
  const [rows, setRows] = useState(tasks)
  const [seen, setSeen] = useState(tasks)
  if (seen !== tasks) {
    setSeen(tasks)
    setRows(tasks)
  }

  const setParam = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(searchParams.toString())
      if (value) next.set(key, value)
      else next.delete(key)
      router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false })
    },
    [pathname, router, searchParams]
  )

  const scope = (SCOPES.find((s) => s.key === searchParams.get('scope'))?.key ?? 'mine') as ScopeKey
  const activeFilters = useMemo(
    () => (searchParams.get('f') ?? '').split(',').filter((f): f is FilterKey => FILTERS.some((x) => x.key === f)),
    [searchParams]
  )
  const projectFilter = searchParams.get('project') ?? ''
  const [query, setQuery] = useState(searchParams.get('q') ?? '')
  const view = useSyncExternalStore(subscribeView, getViewSnapshot, getViewServerSnapshot)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showForm, setShowForm] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const quickAddRef = useRef<HTMLInputElement>(null)

  // Keep ?q= in step with the box without a navigation per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((searchParams.get('q') ?? '') !== query) setParam('q', query)
    }, 300)
    return () => clearTimeout(t)
  }, [query, searchParams, setParam])

  // "n" jumps to quick add, as long as you aren't typing somewhere already.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, select, [contenteditable="true"]')) return
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        quickAddRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const inScope = useCallback(
    (t: Task) => {
      if (scope === 'all') return true
      const mine = t.assignee_person_id === me.personId || (me.ownsUnassigned && !t.assignee_person_id)
      return scope === 'mine' ? mine : !!t.assignee_person_id && t.assignee_person_id !== me.personId
    },
    [scope, me.personId, me.ownsUnassigned]
  )

  const scopeCounts = useMemo(() => {
    const open = rows.filter(isOpen)
    const mine = open.filter((t) => t.assignee_person_id === me.personId || (me.ownsUnassigned && !t.assignee_person_id)).length
    const delegated = open.filter((t) => t.assignee_person_id && t.assignee_person_id !== me.personId).length
    return { mine, delegated, all: open.length }
  }, [rows, me.personId, me.ownsUnassigned])

  const scoped = useMemo(() => rows.filter(inScope), [rows, inScope])

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const t of scoped) {
      if (t.project) map.set(`p:${t.project.id}`, t.project.name)
      else if (t.engagement) map.set(`e:${t.engagement.id}`, t.engagement.name)
    }
    return Array.from(map, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
  }, [scoped])

  const matches = useCallback(
    (t: Task) => {
      if (projectFilter) {
        const [kind, id] = projectFilter.split(':')
        if (kind === 'p' && t.project?.id !== id) return false
        if (kind === 'e' && (t.project || t.engagement?.id !== id)) return false
      }
      const q = query.trim().toLowerCase()
      if (q) {
        const hay = [t.title, t.description, t.project?.name, t.engagement?.name, t.assignee?.full_name, ...t.labels]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false
      }
      for (const f of activeFilters) {
        const b = bucketOf(t.due_date, todayKey)
        if (f === 'overdue' && b !== 'overdue') return false
        if (f === 'week' && !(t.due_date && t.due_date <= addDays(todayKey, 7))) return false
        if (f === 'high' && t.priority !== 'urgent' && t.priority !== 'high') return false
        if (f === 'waiting' && !isWaitingOnOthers(t.labels, myFirstName)) return false
        if (f === 'mymove' && !isMyMove(t.labels, myFirstName)) return false
        if (f === 'nodate' && t.due_date) return false
      }
      return true
    },
    [projectFilter, query, activeFilters, todayKey, myFirstName]
  )

  const visibleOpen = useMemo(() => scoped.filter((t) => isOpen(t) && matches(t)), [scoped, matches])
  const visibleDone = useMemo(
    () =>
      scoped
        .filter((t) => t.status === 'done' && matches(t))
        .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')),
    [scoped, matches]
  )
  const groups = useMemo(() => groupByBucket(visibleOpen, todayKey), [visibleOpen, todayKey])

  // Chip counts follow the scope and search, not the other chips.
  const filterCounts = useMemo(() => {
    const open = scoped.filter(isOpen)
    return {
      overdue: open.filter((t) => bucketOf(t.due_date, todayKey) === 'overdue').length,
      week: open.filter((t) => t.due_date && t.due_date <= addDays(todayKey, 7)).length,
      high: open.filter((t) => t.priority === 'urgent' || t.priority === 'high').length,
      mymove: open.filter((t) => isMyMove(t.labels, myFirstName)).length,
      waiting: open.filter((t) => isWaitingOnOthers(t.labels, myFirstName)).length,
      nodate: open.filter((t) => !t.due_date).length,
    } satisfies Record<FilterKey, number>
  }, [scoped, todayKey, myFirstName])

  function toggleFilter(f: FilterKey) {
    const next = activeFilters.includes(f) ? activeFilters.filter((x) => x !== f) : [...activeFilters, f]
    setParam('f', next.join(','))
  }

  const currentUrl = useMemo(() => {
    const s = searchParams.toString()
    return s ? `${pathname}?${s}` : pathname
  }, [pathname, searchParams])
  const hrefFor = (id: string) => `/my-work/${id}?from=${encodeURIComponent(currentUrl)}`

  // ── Mutations: optimistic, then refresh from the server ────────────────────
  const applyLocal = useCallback((ids: string[], patch: BulkTaskPatch) => {
    const idSet = new Set(ids)
    const person = patch.assigneePersonId ? people.find((p) => p.id === patch.assigneePersonId) : null
    setRows((current) =>
      current.map((t) => {
        if (!idSet.has(t.id)) return t
        const next: Task = { ...t }
        if (patch.status !== undefined) {
          next.status = patch.status
          next.completed_at = patch.status === 'done' ? new Date().toISOString() : null
        }
        if (patch.priority !== undefined) next.priority = patch.priority
        if (patch.dueDate !== undefined) next.due_date = patch.dueDate
        if (patch.assigneePersonId !== undefined) {
          next.assignee_person_id = patch.assigneePersonId
          next.assignee = person ? { id: person.id, full_name: person.name } : null
        }
        if (patch.addLabels || patch.removeLabels) {
          const remove = new Set((patch.removeLabels ?? []).map((l) => l.toLowerCase()))
          const labels = next.labels.filter((l) => !remove.has(l.toLowerCase()))
          for (const l of patch.addLabels ?? []) if (!labels.some((x) => x.toLowerCase() === l.toLowerCase())) labels.push(l)
          next.labels = labels
        }
        return next
      })
    )
  }, [people])

  const runPatch = useCallback(
    async (ids: string[], patch: BulkTaskPatch, message: string, undo?: { ids: string[]; patch: BulkTaskPatch }[]) => {
      const before = rows
      applyLocal(ids, patch)
      const res = await bulkUpdateTasks(ids, patch)
      if (res.error) {
        setRows(before)
        toast.error(res.error)
        return
      }
      toast.success(message, undo?.length
        ? {
            action: {
              label: 'Undo',
              onClick: async () => {
                for (const u of undo) {
                  applyLocal(u.ids, u.patch)
                  await bulkUpdateTasks(u.ids, u.patch)
                }
                router.refresh()
              },
            },
          }
        : undefined)
      router.refresh()
    },
    [rows, applyLocal, router]
  )

  /** Undo for a patch: group the tasks by their old value so each goes back where it was. */
  function undoFor(ids: string[], patch: BulkTaskPatch): { ids: string[]; patch: BulkTaskPatch }[] {
    const subset = rows.filter((t) => ids.includes(t.id))
    const groupBy = <K extends string>(key: (t: Task) => K, make: (k: K) => BulkTaskPatch) => {
      const m = new Map<K, string[]>()
      for (const t of subset) m.set(key(t), [...(m.get(key(t)) ?? []), t.id])
      return Array.from(m, ([k, list]) => ({ ids: list, patch: make(k) }))
    }
    if (patch.status !== undefined) return groupBy((t) => t.status, (s) => ({ status: s as EngagementTaskStatus }))
    if (patch.priority !== undefined) return groupBy((t) => t.priority, (p) => ({ priority: p as EngagementTaskPriority }))
    if (patch.dueDate !== undefined) return groupBy((t) => t.due_date ?? '', (d) => ({ dueDate: d || null }))
    if (patch.assigneePersonId !== undefined) return groupBy((t) => t.assignee_person_id ?? '', (a) => ({ assigneePersonId: a || null }))
    if (patch.addLabels?.length) return [{ ids, patch: { removeLabels: patch.addLabels } }]
    if (patch.removeLabels?.length) {
      return subset.map((t) => ({
        ids: [t.id],
        patch: { addLabels: t.labels.filter((l) => patch.removeLabels!.some((r) => r.toLowerCase() === l.toLowerCase())) },
      }))
    }
    return []
  }

  function patchOne(task: Task, patch: BulkTaskPatch, message: string) {
    void runPatch([task.id], patch, message, undoFor([task.id], patch))
  }

  function patchSelected(patch: BulkTaskPatch, message: string) {
    const ids = Array.from(selected)
    if (!ids.length) return
    void runPatch(ids, patch, message, undoFor(ids, patch))
    setSelected(new Set())
    setSelecting(false)
  }

  async function runDelete(ids: string[]) {
    if (!ids.length) return
    const before = rows
    const idSet = new Set(ids)
    setRows((current) => current.filter((t) => !idSet.has(t.id)))
    const res = await deleteTasks(ids)
    if (res.error) {
      setRows(before)
      toast.error(res.error)
      return
    }
    const n = res.deleted ?? 0
    if (n < ids.length) {
      toast.warning(`Deleted ${n} of ${ids.length}. You can only delete tasks you raised.`)
    } else {
      toast.success(n === 1 ? 'Task deleted' : `${n} tasks deleted`)
    }
    router.refresh()
  }

  function deleteSelected() {
    const ids = Array.from(selected)
    setSelected(new Set())
    setSelecting(false)
    void runDelete(ids)
  }

  function toggleSelect(id: string) {
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const totalOpenVisible = visibleOpen.length
  const anyFilter = activeFilters.length > 0 || !!projectFilter || !!query.trim()

  return (
    <>
      <PageHeader
        title="Tasks"
        count={totalOpenVisible}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg-toggle" role="group" aria-label="View">
              <button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} onClick={() => setStoredView('list')}>List</button>
              <button type="button" className={view === 'board' ? 'active' : ''} aria-pressed={view === 'board'} onClick={() => setStoredView('board')}>Board</button>
            </div>
            {view === 'list' ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-pressed={selecting}
                onClick={() => { setSelecting((s) => !s); setSelected(new Set()) }}
              >
                {selecting ? 'Done selecting' : 'Select'}
              </button>
            ) : null}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowForm(true)}>Full form</button>
          </div>
        }
      />

      <div className="panel overflow-visible">
        <QuickAdd
          todayKey={todayKey}
          people={people}
          projects={projects}
          engagements={engagements}
          defaultAssigneeId={me.personId}
          inputRef={quickAddRef}
          onAdded={(t) => setRows((cur) => [t, ...cur])}
        />

        <div className="tabbar overflow-x-auto px-3! sm:px-5!" role="tablist">
          {SCOPES.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={scope === s.key}
              className={`tab whitespace-nowrap ${scope === s.key ? 'active' : ''}`}
              onClick={() => { setParam('scope', s.key === 'mine' ? '' : s.key); setSelected(new Set()) }}
            >
              {s.label} <span className="ml-1 text-[var(--text-3)]">{scopeCounts[s.key]}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2 border-b border-[var(--border)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 flex-wrap gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tasks"
              aria-label="Search tasks"
              className="os-input min-w-0 flex-1 basis-48"
            />
            {projectOptions.length > 1 ? (
              <select
                className="os-select w-auto min-w-0 max-w-full basis-48"
                value={projectFilter}
                onChange={(e) => setParam('project', e.target.value)}
                aria-label="Project"
              >
                <option value="">All projects</option>
                {projectOptions.map((p) => (<option key={p.value} value={p.value}>{p.label}</option>))}
              </select>
            ) : null}
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
            {FILTERS.filter((f) => filterCounts[f.key] > 0 || activeFilters.includes(f.key)).map((f) => {
              const on = activeFilters.includes(f.key)
              return (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleFilter(f.key)}
                  className={`shrink-0 whitespace-nowrap rounded-pill border px-3 py-1.5 text-xs font-semibold transition ${
                    on
                      ? 'border-[var(--accent-strong)] bg-[var(--accent-dim)] text-[var(--accent-strong)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-2)] hover:border-[var(--border-light)]'
                  }`}
                >
                  {f.label} <span className={on ? '' : 'text-[var(--text-3)]'}>{filterCounts[f.key]}</span>
                </button>
              )
            })}
            {anyFilter ? (
              <button
                type="button"
                className="shrink-0 whitespace-nowrap px-2 text-xs font-semibold text-[var(--text-3)] hover:text-[var(--text)]"
                onClick={() => {
                  setQuery('')
                  const next = new URLSearchParams(searchParams.toString())
                  next.delete('f'); next.delete('project'); next.delete('q')
                  router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false })
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        {view === 'board' ? (
          <div className="px-4 pb-6 pt-3 sm:px-6">
            <Board
              key={`${scope}|${activeFilters.join(',')}|${projectFilter}|${query}`}
              initialTasks={[...visibleOpen, ...visibleDone]}
              fromPath={currentUrl}
            />
          </div>
        ) : (
          <div className="pb-2">
            {groups.length === 0 ? (
              <div className="empty">
                <p className="empty-title">{anyFilter ? 'Nothing matches' : 'All clear'}</p>
                <p className="mt-1">{anyFilter ? 'Try clearing a filter.' : 'Nothing open here. Add a task above, or press N.'}</p>
              </div>
            ) : (
              groups.map((g) => (
                <section key={g.key} aria-labelledby={`grp-${g.key}`}>
                  <div className="flex items-center gap-2 bg-[var(--surface)] px-4 py-1.5 sm:px-5">
                    {selecting ? (
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--blue-ink)]"
                        aria-label={`Select all in ${g.label}`}
                        checked={g.tasks.every((t) => selected.has(t.id))}
                        onChange={(e) =>
                          setSelected((cur) => {
                            const next = new Set(cur)
                            for (const t of g.tasks) {
                              if (e.target.checked) next.add(t.id)
                              else next.delete(t.id)
                            }
                            return next
                          })
                        }
                      />
                    ) : null}
                    <h2
                      id={`grp-${g.key}`}
                      className={`m-0 text-[11px] font-bold uppercase tracking-[0.09em] ${g.key === 'overdue' ? 'text-[var(--red-strong)]' : 'text-[var(--text-3)]'}`}
                    >
                      {g.label}
                    </h2>
                    <span className="text-[11px] font-semibold text-[var(--text-3)]">{g.tasks.length}</span>
                  </div>
                  <ul className="m-0 list-none divide-y divide-[var(--border)] p-0">
                    {g.tasks.map((t) => (
                      <TaskRow
                        key={t.id}
                        task={t}
                        todayKey={todayKey}
                        me={{ personId: me.personId, firstName: myFirstName }}
                        people={people}
                        selecting={selecting}
                        selected={selected.has(t.id)}
                        href={hrefFor(t.id)}
                        onToggleSelect={() => toggleSelect(t.id)}
                        onComplete={() => patchOne(t, { status: 'done' }, `Done: ${t.title}`)}
                        onReopen={() => patchOne(t, { status: 'backlog' }, `Reopened: ${t.title}`)}
                        onPatch={(patch, message) => patchOne(t, patch, message)}
                        onDelete={() => void runDelete([t.id])}
                      />
                    ))}
                  </ul>
                </section>
              ))
            )}

            {visibleDone.length ? (
              <section className="border-t border-[var(--border)]">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[11px] font-bold uppercase tracking-[0.09em] text-[var(--text-3)] hover:text-[var(--text)] sm:px-5"
                  aria-expanded={showDone}
                  onClick={() => setShowDone((s) => !s)}
                >
                  <span aria-hidden="true" className={`transition ${showDone ? 'rotate-90' : ''}`}>›</span>
                  Done in the last 2 weeks <span className="font-semibold">{visibleDone.length}</span>
                </button>
                {showDone ? (
                  <ul className="m-0 list-none divide-y divide-[var(--border)] p-0">
                    {visibleDone.map((t) => (
                      <TaskRow
                        key={t.id}
                        task={t}
                        todayKey={todayKey}
                        me={{ personId: me.personId, firstName: myFirstName }}
                        people={people}
                        selecting={false}
                        selected={false}
                        href={hrefFor(t.id)}
                        onToggleSelect={() => {}}
                        onComplete={() => {}}
                        onReopen={() => patchOne(t, { status: 'backlog' }, `Reopened: ${t.title}`)}
                        onPatch={(patch, message) => patchOne(t, patch, message)}
                        onDelete={() => void runDelete([t.id])}
                      />
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
      </div>

      {selecting ? (
        <BulkBar
          count={selected.size}
          todayKey={todayKey}
          people={people}
          onApply={patchSelected}
          onDelete={deleteSelected}
          onClear={() => { setSelected(new Set()); setSelecting(false) }}
        />
      ) : null}

      {showForm ? (
        <TaskForm
          people={people}
          engagements={engagements}
          initialAssigneeId={me.personId}
          onCreated={() => router.refresh()}
          onClose={() => setShowForm(false)}
        />
      ) : null}
    </>
  )
}
