'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import { formatTaskSchedule } from '@/lib/os'
import type { BoardColumn, ProjectListItem, TaskWithWorkstream, Workstream } from '@/lib/types'
import PriorityBadge from './PriorityBadge'
import TaskSlideOver from './TaskSlideOver'

const NO_COLUMN = '__none__'

interface ProjectKanbanTasksProps {
  projectId: string
  /** The project's own workstream: quick add lands in its first column. */
  workstreamId: string
  tasks: TaskWithWorkstream[]
  columns: BoardColumn[]
  workstreams: Workstream[]
  /** The project itself, so the slide-over keeps the card linked to it on save. */
  project: ProjectListItem
}

function visibleTags(tags: string[]) {
  return tags.filter((tag) => !tag.startsWith('archived-'))
}

export default function ProjectKanbanTasks({
  projectId,
  workstreamId,
  tasks: initialTasks,
  columns,
  workstreams,
  project,
}: ProjectKanbanTasksProps) {
  const router = useRouter()
  const [tasks, setTasks] = useState(initialTasks)
  const [filter, setFilter] = useState<string>('all')
  const [showDone, setShowDone] = useState(false)
  const [activeTask, setActiveTask] = useState<TaskWithWorkstream | null>(null)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // router.refresh() hands down fresh server data; take it over local edits.
  useEffect(() => {
    setTasks(initialTasks)
  }, [initialTasks])

  const columnsById = useMemo(() => new Map(columns.map((column) => [column.id, column])), [columns])

  const projectColumns = useMemo(
    () =>
      columns
        .filter((column) => column.workstream_id === workstreamId)
        .sort((a, b) => a.sort_order - b.sort_order),
    [columns, workstreamId]
  )
  const backlogColumnId = projectColumns[0]?.id ?? null

  const openTasks = tasks.filter((task) => !task.completed_at)
  const doneTasks = tasks.filter((task) => task.completed_at)

  // Open tasks grouped by board column, in board order. Cards on another
  // workstream's board, or with no column, still get a group.
  const groups = useMemo(() => {
    const byColumn = new Map<string, TaskWithWorkstream[]>()
    for (const task of tasks) {
      if (task.completed_at) continue
      const key = task.column_id && columnsById.has(task.column_id) ? task.column_id : NO_COLUMN
      byColumn.set(key, [...(byColumn.get(key) ?? []), task])
    }

    return Array.from(byColumn, ([key, rows]) => {
      const column = columnsById.get(key)
      return {
        key,
        label: column?.label ?? 'No column',
        order: column ? column.sort_order : Number.MAX_SAFE_INTEGER,
        rows,
      }
    }).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
  }, [columnsById, tasks])

  // Chips: every column label that holds open work, plus the board's own
  // columns bar the last (Done), so the row stays stable as cards move.
  const filterLabels = useMemo(() => {
    const labels = new Set(projectColumns.slice(0, -1).map((column) => column.label))
    for (const group of groups) labels.add(group.label)
    return Array.from(labels)
  }, [groups, projectColumns])

  const visibleGroups = filter === 'all' ? groups : groups.filter((group) => group.label === filter)

  function handleSaved(saved: TaskWithWorkstream) {
    setTasks((current) =>
      saved.project_id === projectId
        ? current.map((task) => (task.id === saved.id ? saved : task))
        : current.filter((task) => task.id !== saved.id)
    )
  }

  function handleCompleted(taskId: string) {
    const now = new Date().toISOString()
    setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, completed_at: now } : task)))
  }

  async function handleQuickAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = draft.trim()
    if (!title || adding) return

    setAdding(true)
    setError(null)
    try {
      const response = await apiFetch<{ task: TaskWithWorkstream }>('/api/os/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          workstream_id: workstreamId,
          project_id: projectId,
          column_id: backlogColumnId,
        }),
      })
      setTasks((current) => [...current, response.task])
      setDraft('')
      router.refresh()
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Failed to add task')
    } finally {
      setAdding(false)
    }
  }

  return (
    <div>
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {['all', ...filterLabels].map((label) => {
            const active = filter === label
            return (
              <button
                key={label}
                type="button"
                onClick={() => setFilter(label)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                    : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:bg-[var(--surface-2)]'
                }`}
              >
                {label === 'all' ? 'All' : label}
              </button>
            )
          })}
        </div>
        <span className="text-xs font-medium text-[color:var(--text-3)]">{openTasks.length} open</span>
      </div>

      {openTasks.length === 0 && doneTasks.length === 0 ? (
        <p className="text-[13px] text-[color:var(--text-3)]">
          No tasks yet. Add one below, or link an engagement in the status panel.
        </p>
      ) : null}

      <div className="space-y-4">
        {visibleGroups.map((group) => (
          <TaskGroup
            key={group.key}
            title={`${group.label} (${group.rows.length})`}
            rows={group.rows}
            onOpen={setActiveTask}
          />
        ))}

        {doneTasks.length > 0 ? (
          <div>
            <button
              type="button"
              onClick={() => setShowDone((open) => !open)}
              aria-expanded={showDone}
              className="text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)] hover:text-[color:var(--text-2)]"
            >
              {showDone ? '▾' : '▸'} Done ({doneTasks.length})
            </button>
            {showDone ? (
              <div className="mt-2">
                <TaskGroup rows={doneTasks} onOpen={setActiveTask} muted />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <form onSubmit={handleQuickAdd} className="mt-4">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={`Add a task to ${projectColumns[0]?.label ?? 'the board'}, press Enter`}
          disabled={adding}
          className="os-input w-full disabled:opacity-60"
          aria-label="Quick add task"
        />
        {error ? <p className="mt-2 text-xs text-[color:var(--red-strong)]">{error}</p> : null}
      </form>

      <TaskSlideOver
        open={activeTask !== null}
        onClose={() => setActiveTask(null)}
        task={activeTask}
        workstreams={workstreams}
        projects={[project]}
        columns={columns}
        onSaved={handleSaved}
        onDeleted={handleCompleted}
      />
    </div>
  )
}

function TaskGroup({
  title,
  rows,
  onOpen,
  muted = false,
}: {
  title?: string
  rows: TaskWithWorkstream[]
  onOpen: (task: TaskWithWorkstream) => void
  muted?: boolean
}) {
  return (
    <div>
      {title ? (
        <div className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">{title}</div>
      ) : null}
      <ul className="divide-y divide-[color:var(--border)] overflow-hidden rounded-xl border border-[color:var(--border)]">
        {rows.map((task) => {
          const tags = visibleTags(task.tags)
          return (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => onOpen(task)}
                className={`flex w-full flex-col gap-2 px-3 py-2.5 text-left transition hover:bg-[var(--surface-2)] sm:flex-row sm:items-center sm:gap-3 ${
                  muted ? 'opacity-70' : ''
                }`}
              >
                <PriorityBadge priority={task.priority} className="self-start sm:self-auto" />
                <span
                  className={`min-w-0 flex-1 text-sm font-medium text-[color:var(--text)] ${muted ? 'line-through' : ''}`}
                >
                  {task.title}
                </span>
                {tags.length > 0 ? (
                  <span className="flex flex-wrap gap-1.5">
                    {tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-[color:var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[color:var(--text-2)]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </span>
                ) : null}
                {task.due_date ? (
                  <span className="shrink-0 text-xs text-[color:var(--text-2)]">
                    {formatTaskSchedule(task.due_date, task.due_time)}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
