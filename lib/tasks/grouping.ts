import { ENGAGEMENT_TASK_PRIORITY_RANK, type EngagementTaskWithRelations } from '@/lib/types'
import { addDays } from './dates'

export type TaskBucket = 'overdue' | 'today' | 'week' | 'later' | 'nodate'

export const TASK_BUCKETS: { key: TaskBucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'nodate', label: 'No date' },
]

export function isOpen(t: { status: string }): boolean {
  return t.status !== 'done' && t.status !== 'cancelled'
}

export function bucketOf(due: string | null, todayKey: string): TaskBucket {
  if (!due) return 'nodate'
  if (due < todayKey) return 'overdue'
  if (due === todayKey) return 'today'
  if (due <= addDays(todayKey, 7)) return 'week'
  return 'later'
}

/** Soonest first, then most urgent, then newest. */
export function compareTasks(a: EngagementTaskWithRelations, b: EngagementTaskWithRelations): number {
  if (a.due_date !== b.due_date) {
    if (!a.due_date) return 1
    if (!b.due_date) return -1
    return a.due_date.localeCompare(b.due_date)
  }
  const p = ENGAGEMENT_TASK_PRIORITY_RANK[b.priority] - ENGAGEMENT_TASK_PRIORITY_RANK[a.priority]
  if (p !== 0) return p
  return b.created_at.localeCompare(a.created_at)
}

export function groupByBucket(
  tasks: EngagementTaskWithRelations[],
  todayKey: string
): { key: TaskBucket; label: string; tasks: EngagementTaskWithRelations[] }[] {
  const map = new Map<TaskBucket, EngagementTaskWithRelations[]>()
  for (const t of tasks) {
    const k = bucketOf(t.due_date, todayKey)
    const list = map.get(k) ?? []
    list.push(t)
    map.set(k, list)
  }
  return TASK_BUCKETS.flatMap((b) => {
    const list = map.get(b.key)
    if (!list?.length) return []
    // No-date tasks have no date to sort by, so lead with priority there.
    return [{ ...b, tasks: list.sort(compareTasks) }]
  })
}

// "Waiting on" is carried as a label, waiting-<name> (waiting-lee, waiting-rob),
// which is how tasks have been tagged since the Add Shutters build. No new column.
const WAITING_PREFIX = 'waiting-'

export function waitingOn(labels: string[]): string[] {
  return labels
    .filter((l) => l.toLowerCase().startsWith(WAITING_PREFIX) && l.length > WAITING_PREFIX.length)
    .map((l) => l.slice(WAITING_PREFIX.length).replace(/[-_]+/g, ' '))
    .map((n) => n.replace(/\b\w/g, (c) => c.toUpperCase()))
}

/** First name, lower-cased, for matching waiting-<name> to the signed-in person. */
export function firstNameKey(fullName: string | null | undefined): string {
  return (fullName ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
}

/**
 * Waiting on someone else: has a waiting-<name> label that isn't me. A task
 * labelled waiting-rob is Rob's move, so on Rob's list it is not "waiting".
 */
export function isWaitingOnOthers(labels: string[], myFirstName: string): boolean {
  return waitingOn(labels).some((n) => n.toLowerCase() !== myFirstName)
}

export function isMyMove(labels: string[], myFirstName: string): boolean {
  return !!myFirstName && waitingOn(labels).some((n) => n.toLowerCase() === myFirstName)
}

export function waitingLabel(name: string): string {
  return `${WAITING_PREFIX}${name.trim().toLowerCase().replace(/\s+/g, '-')}`
}

// ── Task board views (engagement and project Tasks tabs) ───────────────────

export type TaskView = 'board' | 'list' | 'due' | 'phase'

export const TASK_VIEW_LABELS: Record<TaskView, string> = {
  board: 'Board',
  list: 'List',
  due: 'By due date',
  phase: 'By phase',
}

export type TaskGroup<T> = { key: string; label: string; tasks: T[]; collapsed?: boolean }

const STATUS_ORDER = ['in_progress', 'review', 'backlog', 'done', 'cancelled'] as const
const STATUS_LABEL: Record<string, string> = {
  in_progress: 'In progress',
  review: 'Review',
  backlog: 'Backlog',
  done: 'Done',
  cancelled: 'Cancelled',
}

/** List view: open work first (in progress, review, backlog), done and cancelled folded away. */
export function groupByStatus<T extends EngagementTaskWithRelations>(tasks: T[]): TaskGroup<T>[] {
  return STATUS_ORDER.flatMap((s) => {
    const list = tasks.filter((t) => t.status === s)
    if (!list.length) return []
    return [{ key: s, label: STATUS_LABEL[s], tasks: list.sort(compareTasks), collapsed: !isOpen({ status: s }) }]
  })
}

/**
 * Project plan view: open tasks under each phase in plan order, then tasks
 * with no phase. Phases with nothing open are left out.
 */
export function groupByPhase<T extends EngagementTaskWithRelations>(
  tasks: T[],
  phases: Array<{ id: string; name: string }>
): TaskGroup<T>[] {
  const open = tasks.filter(isOpen)
  const known = new Set(phases.map((p) => p.id))
  const groups: TaskGroup<T>[] = phases.flatMap((p) => {
    const list = open.filter((t) => t.phase_id === p.id)
    return list.length ? [{ key: p.id, label: p.name, tasks: list.sort(compareTasks) }] : []
  })
  const loose = open.filter((t) => !t.phase_id || !known.has(t.phase_id))
  if (loose.length) groups.push({ key: 'none', label: 'No phase', tasks: loose.sort(compareTasks) })
  return groups
}
