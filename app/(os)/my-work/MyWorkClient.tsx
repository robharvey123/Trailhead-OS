'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import Board from '@/components/kanban/Board'
import TaskForm from '@/components/tasks/TaskForm'
import TaskStatusBadge from '@/components/tasks/TaskStatusBadge'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import PageHeader from '@/components/ui/PageHeader'
import { daysUntil, formatDateShort } from '@/lib/format'
import {
  ENGAGEMENT_TASK_BOARD_COLUMNS,
  ENGAGEMENT_TASK_PRIORITY_LABELS,
  ENGAGEMENT_TASK_PRIORITY_RANK,
  ENGAGEMENT_TASK_STATUSES,
  ENGAGEMENT_TASK_STATUS_LABELS,
  type EngagementTask,
  type EngagementTaskPriority,
  type EngagementTaskStatus,
  type EngagementTaskWithRelations,
} from '@/lib/types'

type Named = { id: string; name: string }

// The whole view is described by the URL, so Back, refresh and a pasted link
// all return to it:
//   tab       assigned (default) | reported | engagements | unassigned
//   status    open (default) | all | backlog | in_progress | review | done | cancelled
//   due       overdue | today | week | none
//   priority  low | normal | high | urgent
//   from, to  due-date range, YYYY-MM-DD
//   sort      due_asc (default) | due_desc | created_desc | created_asc
//   view      board (list is the default)
//   new=1     opens the new-task form, then removes itself
// A default is written as an absent parameter.

const TABS = [
  { key: 'assigned', label: 'Assigned to me', empty: 'Open tasks assigned to you appear here.' },
  { key: 'reported', label: 'Reported by me', empty: 'Open tasks you raised appear here.' },
  { key: 'engagements', label: 'All my engagements', empty: 'Open tasks on the engagements you contribute to appear here.' },
  { key: 'unassigned', label: 'Unassigned', empty: 'Open tasks on active work that nobody is assigned to appear here.' },
] as const
type TabKey = (typeof TABS)[number]['key']

const SORTS = [
  { key: 'due_asc', label: 'Due date (overdue first)' },
  { key: 'due_desc', label: 'Due date (latest first)' },
  { key: 'created_desc', label: 'Newest first' },
  { key: 'created_asc', label: 'Oldest first' },
] as const
type SortKey = (typeof SORTS)[number]['key']

/** 'open' is every status except done and cancelled, and is the default. */
type StatusFilter = 'open' | 'all' | EngagementTaskStatus

const DUE_FILTERS = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Due today' },
  { key: 'week', label: 'Due in the next 7 days' },
  { key: 'none', label: 'No due date' },
] as const
type DueFilter = (typeof DUE_FILTERS)[number]['key']

/** The parameters "Clear filters" removes. The tab, the sort and the view stay. */
const FILTER_PARAMS = ['status', 'due', 'priority', 'from', 'to'] as const

const isOpen = (task: EngagementTask) => task.status !== 'done' && task.status !== 'cancelled'

function matchesStatus(task: EngagementTask, filter: StatusFilter) {
  if (filter === 'all') return true
  if (filter === 'open') return isOpen(task)
  return task.status === filter
}

/** Only an open task can be overdue: a finished task with a past due date is just finished. */
function matchesDue(task: EngagementTask, filter: DueFilter) {
  const days = daysUntil(task.due_date)
  if (filter === 'none') return days === null
  if (days === null) return false
  if (filter === 'overdue') return days < 0 && isOpen(task)
  if (filter === 'today') return days === 0
  return days >= 0 && days <= 7
}

// The default list is grouped by how soon each task is due. "This week" is the
// next seven days, the same window the dashboard uses. Finished tasks only
// appear when a status filter asks for them, and get a group of their own so
// "Overdue" never holds finished work.
const GROUPS = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No date' },
  { key: 'closed', label: 'Done and cancelled' },
] as const
type GroupKey = (typeof GROUPS)[number]['key']

function groupOf(task: EngagementTask): GroupKey {
  if (!isOpen(task)) return 'closed'
  const days = daysUntil(task.due_date)
  if (days === null) return 'none'
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  return days <= 7 ? 'week' : 'later'
}

/** due_date compare with nulls always sorted last, regardless of direction. */
function compareDue(a: string | null, b: string | null, dir: 1 | -1) {
  if (a === b) return 0
  if (!a) return 1
  if (!b) return -1
  return a.localeCompare(b) * dir
}

/** Soonest due first, undated last, ties broken by priority (urgent first). */
function compareSoonest(a: EngagementTask, b: EngagementTask) {
  return (
    compareDue(a.due_date, b.due_date, 1) ||
    ENGAGEMENT_TASK_PRIORITY_RANK[b.priority] - ENGAGEMENT_TASK_PRIORITY_RANK[a.priority]
  )
}

const COLUMN_COUNT = 5
const NO_TASKS: EngagementTaskWithRelations[] = []

export default function MyWorkClient({
  currentPersonId,
  assigned,
  reported,
  engagementTasks,
  unassigned,
  people,
  engagements,
}: {
  currentPersonId: string
  assigned: EngagementTaskWithRelations[]
  reported: EngagementTaskWithRelations[]
  engagementTasks: EngagementTaskWithRelations[]
  /** Open, unassigned tasks on active work. `null` for roles that do not get the tab. */
  unassigned: EngagementTaskWithRelations[] | null
  people: Named[]
  engagements: Named[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  /** Apply several parameter changes in one navigation. An empty value removes the parameter. */
  const updateParams = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(searchParams.toString())
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false })
    },
    [pathname, router, searchParams]
  )

  const tabs = TABS.filter((t) => t.key !== 'unassigned' || unassigned !== null)
  const activeTab = tabs.find((t) => t.key === searchParams.get('tab')) ?? tabs[0]
  const tab: TabKey = activeTab.key
  const setTab = (next: TabKey) => updateParams({ tab: next === 'assigned' ? '' : next })

  const statusParam = searchParams.get('status')
  const statusFilter: StatusFilter =
    statusParam === 'all' || ENGAGEMENT_TASK_STATUSES.includes(statusParam as EngagementTaskStatus)
      ? (statusParam as StatusFilter)
      : 'open'

  const dueFilter: DueFilter | '' = DUE_FILTERS.find((d) => d.key === searchParams.get('due'))?.key ?? ''
  const priorityFilter = (searchParams.get('priority') ?? '') as EngagementTaskPriority | ''
  const dueFrom = searchParams.get('from') ?? ''
  const dueTo = searchParams.get('to') ?? ''
  const sort: SortKey = SORTS.find((s) => s.key === searchParams.get('sort'))?.key ?? 'due_asc'
  const view: 'list' | 'board' = searchParams.get('view') === 'board' ? 'board' : 'list'

  // The status filter does not apply on the board, where the columns are the statuses.
  const statusNarrows = view === 'list' && statusFilter !== 'open'
  const filtersActive = statusNarrows || !!dueFilter || !!priorityFilter || !!dueFrom || !!dueTo
  const clearFilters = () => updateParams(Object.fromEntries(FILTER_PARAMS.map((key) => [key, ''])))

  // `?new=1` (the top bar's "New" menu) opens the form. The parameter is then
  // removed, so a refresh or the Back button does not open it a second time.
  const wantsNew = searchParams.get('new') === '1'
  const [showForm, setShowForm] = useState(false)
  useEffect(() => {
    if (!wantsNew) return
    const frame = window.requestAnimationFrame(() => {
      setShowForm(true)
      updateParams({ new: '' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [wantsNew, updateParams])

  const source =
    tab === 'assigned' ? assigned : tab === 'reported' ? reported : tab === 'unassigned' ? unassigned ?? NO_TASKS : engagementTasks

  // A new task's reporter is always me. Reveal the tab where it actually lands,
  // so it never looks like the create silently failed.
  function handleCreated(task: EngagementTask) {
    setTab(task.assignee_person_id === currentPersonId ? 'assigned' : 'reported')
  }

  // Shared base: the priority and due filters apply to both views. Status and
  // sort are list-only (on the board, columns are the statuses and order is manual).
  const base = useMemo(
    () =>
      source.filter((t) => {
        if (priorityFilter && t.priority !== priorityFilter) return false
        if (dueFilter && !matchesDue(t, dueFilter)) return false
        if (dueFrom && (!t.due_date || t.due_date < dueFrom)) return false
        if (dueTo && (!t.due_date || t.due_date > dueTo)) return false
        return true
      }),
    [source, priorityFilter, dueFilter, dueFrom, dueTo]
  )

  const rows = useMemo(() => {
    const filtered = base.filter((t) => matchesStatus(t, statusFilter))
    return [...filtered].sort((a, b) => {
      if (sort === 'created_desc') return b.created_at.localeCompare(a.created_at)
      if (sort === 'created_asc') return a.created_at.localeCompare(b.created_at)
      if (sort === 'due_desc') {
        return (
          compareDue(a.due_date, b.due_date, -1) ||
          ENGAGEMENT_TASK_PRIORITY_RANK[b.priority] - ENGAGEMENT_TASK_PRIORITY_RANK[a.priority]
        )
      }
      return compareSoonest(a, b)
    })
  }, [base, statusFilter, sort])

  // The default sort is drawn in groups. Open tasks sorted soonest-first already
  // run overdue, today, this week, later, no date; finished tasks follow, most
  // recently finished first. Any other sort is a flat list.
  const groups = useMemo(() => {
    if (sort !== 'due_asc') return null
    const byGroup = new Map<GroupKey, EngagementTaskWithRelations[]>()
    for (const task of rows) {
      const key = groupOf(task)
      const list = byGroup.get(key)
      if (list) list.push(task)
      else byGroup.set(key, [task])
    }
    byGroup
      .get('closed')
      ?.sort((a, b) => (b.completed_at ?? b.updated_at).localeCompare(a.completed_at ?? a.updated_at))
    return GROUPS.flatMap((group) => {
      const tasks = byGroup.get(group.key)
      return tasks ? [{ ...group, tasks }] : []
    })
  }, [rows, sort])

  // The board has no column for cancelled tasks, so they are not counted on it.
  const boardCount = useMemo(
    () => base.filter((t) => ENGAGEMENT_TASK_BOARD_COLUMNS.includes(t.status)).length,
    [base]
  )

  // The detail page's Back link returns here, filters and all. `new` is never carried.
  const here = useMemo(() => {
    const params = new URLSearchParams(searchParams.toString())
    params.delete('new')
    return params.size ? `${pathname}?${params}` : pathname
  }, [pathname, searchParams])

  function renderRow(t: EngagementTaskWithRelations) {
    return (
      // .row-link: the name cell's <a> stretches a transparent ::after across
      // the row, so the whole row is clickable while Tab/Enter and
      // cmd/middle-click keep working.
      <tr key={t.id} className="row-link">
        <td className="td-name">
          <Link href={`/my-work/${t.id}?from=${encodeURIComponent(here)}`}>{t.title}</Link>
        </td>
        <td>{t.engagement?.name ?? t.project?.name ?? '—'}</td>
        <td><TaskStatusBadge status={t.status} /></td>
        <td>{ENGAGEMENT_TASK_PRIORITY_LABELS[t.priority]}</td>
        <td className="td-num">{formatDateShort(t.due_date)}</td>
      </tr>
    )
  }

  return (
    <>
    <PageHeader
      title="Tasks"
      count={view === 'board' ? boardCount : rows.length}
      actions={
        <>
          <div className="tabbar border-0! p-0!" role="group" aria-label="View">
            <button type="button" className={`tab ${view === 'list' ? 'active' : ''}`} aria-pressed={view === 'list'} onClick={() => updateParams({ view: '' })}>List</button>
            <button type="button" className={`tab ${view === 'board' ? 'active' : ''}`} aria-pressed={view === 'board'} onClick={() => updateParams({ view: 'board' })}>Board</button>
          </div>
          <Button variant="primary" size="sm" onClick={() => setShowForm(true)}>New task</Button>
        </>
      }
    />
    <div className="panel overflow-hidden">
      <div className="tabbar" role="group" aria-label="Which tasks">
        {tabs.map((t) => (
          <button key={t.key} type="button" className={`tab ${tab === t.key ? 'active' : ''}`} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      <div className="filterbar">
        {view === 'list' ? (
          <>
            <select
              className="filter-select"
              aria-label="Status"
              value={statusFilter}
              onChange={(e) => updateParams({ status: e.target.value === 'open' ? '' : e.target.value })}
            >
              <option value="open">Open</option>
              <option value="all">All statuses</option>
              {ENGAGEMENT_TASK_STATUSES.map((s) => (<option key={s} value={s}>{ENGAGEMENT_TASK_STATUS_LABELS[s]}</option>))}
            </select>
            <select
              className="filter-select"
              aria-label="Sort by"
              value={sort}
              onChange={(e) => updateParams({ sort: e.target.value === 'due_asc' ? '' : e.target.value })}
            >
              {SORTS.map((s) => (<option key={s.key} value={s.key}>{s.label}</option>))}
            </select>
          </>
        ) : null}
        <select className="filter-select" aria-label="Due" value={dueFilter} onChange={(e) => updateParams({ due: e.target.value })}>
          <option value="">Any due date</option>
          {DUE_FILTERS.map((d) => (<option key={d.key} value={d.key}>{d.label}</option>))}
        </select>
        <select className="filter-select" aria-label="Priority" value={priorityFilter} onChange={(e) => updateParams({ priority: e.target.value })}>
          <option value="">All priorities</option>
          {(Object.keys(ENGAGEMENT_TASK_PRIORITY_LABELS) as EngagementTaskPriority[]).map((p) => (<option key={p} value={p}>{ENGAGEMENT_TASK_PRIORITY_LABELS[p]}</option>))}
        </select>
        <label className="filter-date">
          Due from
          <input type="date" className="filter-select" value={dueFrom} max={dueTo || undefined} onChange={(e) => updateParams({ from: e.target.value })} />
        </label>
        <label className="filter-date">
          to
          <input type="date" className="filter-select" value={dueTo} min={dueFrom || undefined} onChange={(e) => updateParams({ to: e.target.value })} />
        </label>
        {filtersActive ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
        ) : null}
      </div>

      <div className="px-6 pb-6 pt-3">
        {view === 'board' ? (
          // Re-key so the board re-seeds its local state when the tab or a shared
          // filter changes. The key stays stable across the post-move router.refresh(),
          // so the optimistic drag state (now the server truth) doesn't flash/revert.
          <Board
            key={`${tab}|${priorityFilter}|${dueFilter}|${dueFrom}|${dueTo}`}
            initialTasks={base}
            fromPath={here}
          />
        ) : rows.length === 0 ? (
          filtersActive ? (
            <EmptyState
              title="No tasks match these filters"
              description="Nothing in this tab fits the filters you have set."
              action={<Button variant="secondary" onClick={clearFilters}>Clear filters</Button>}
            />
          ) : (
            <EmptyState
              title="No open tasks"
              description={activeTab.empty}
              action={<Button variant="secondary" onClick={() => setShowForm(true)}>New task</Button>}
            />
          )
        ) : (
          <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th scope="col">Title</th><th scope="col">Work</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Due</th></tr></thead>
            {groups ? (
              groups.map((group) => (
                <tbody key={group.key}>
                  <tr>
                    <th colSpan={COLUMN_COUNT} scope="rowgroup" className="bg-[var(--surface)] px-[10px] py-2 text-left md:px-4">
                      <span className={`os-label ${group.key === 'overdue' ? 'text-[var(--red-strong)]!' : ''}`}>{group.label}</span>
                      <span className="td-num ml-2">{group.tasks.length}</span>
                    </th>
                  </tr>
                  {group.tasks.map(renderRow)}
                </tbody>
              ))
            ) : (
              <tbody>{rows.map(renderRow)}</tbody>
            )}
          </table>
          </div>
        )}
      </div>

      {showForm ? (
        <TaskForm
          people={people}
          engagements={engagements}
          initialAssigneeId={currentPersonId}
          onCreated={handleCreated}
          onClose={() => setShowForm(false)}
        />
      ) : null}
    </div>
    </>
  )
}
