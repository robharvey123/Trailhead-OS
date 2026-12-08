'use client'

import { toast } from 'sonner'

import Link from 'next/link'
import { useMemo, useState, type ReactNode } from 'react'
import { completeTask } from '@/app/(os)/my-work/actions'
import { getPriorityClasses } from '@/lib/os'
import PageHeader from '@/components/ui/PageHeader'
import StatusBadge from './StatusBadge'
import type {
  DailyBriefCalendarEvent,
  DailyBriefData,
  DailyBriefDay,
  DailyBriefQuote,
  DailyBriefTask,
} from '@/lib/db/daily-brief'

function formatLongDate(value: Date) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(value)
}

function formatCompactDate(value: string) {
  const date = new Date(`${value}T00:00:00`)

  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date)
}

function formatTimelineDate(value: string) {
  const date = new Date(`${value}T00:00:00`)

  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
  }).format(date)
}

function formatShortDate(value: string) {
  const date = new Date(value)

  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
  }).format(date)
}

function formatEventTime(value: string) {
  const date = new Date(value)

  return new Intl.DateTimeFormat('en-GB', {
    timeStyle: 'short',
  }).format(date)
}

function pluralize(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`
}

/**
 * The brief exists to triage: "2 urgent actions" is worthless if clicking one
 * lands on an unfiltered list. Deep-link to the task itself and carry a `from`
 * so the detail view can offer a way back to where the decision was made.
 */
function getTaskHref(taskId: string) {
  return `/my-work/${taskId}?from=/dashboard`
}

function isOverdue(task: DailyBriefTask, todayKey: string) {
  return Boolean(task.due_date) && task.due_date! < todayKey
}

function getPriorityLabel(priority: DailyBriefTask['priority']) {
  if (priority === 'critical') {
    return 'URGENT'
  }

  return priority.toUpperCase()
}

function getAccentClasses(priority: DailyBriefTask['priority']) {
  if (priority === 'high') {
    return {
      border: 'border-l-[color:var(--amber)]',
      text: 'text-[var(--amber-strong)]!',
    }
  }

  return {
    border: 'border-l-[color:var(--red)]',
    text: 'text-[var(--red-strong)]!',
  }
}


function PriorityPill({ priority }: { priority: DailyBriefTask['priority'] }) {
  return (
    <span
      className={`inline-flex rounded-pill border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${getPriorityClasses(
        priority === 'critical' ? 'urgent' : priority
      )}`}
    >
      {getPriorityLabel(priority)}
    </span>
  )
}

function ActionRequiredRow({ task, todayKey }: { task: DailyBriefTask; todayKey: string }) {
  const accent = getAccentClasses(task.priority)
  const overdue = isOverdue(task, todayKey)

  return (
    <Link
      href={getTaskHref(task.id)}
      className={`block os-card px-3 py-3 transition hover:border-[color:var(--accent)] hover:bg-[var(--surface-2)] border-l-4 sm:px-4 ${accent.border}`}
    >
      {/* One meta line (state and date) over the title. The state used to be
          said twice, as an eyebrow and again under the title, which cost every
          row an extra line on a phone. */}
      <div className="flex items-center justify-between gap-3">
        <p className={`os-label ${overdue ? 'text-[color:var(--red-strong)]' : accent.text}`}>
          {overdue ? `Overdue · ${formatShortDate(task.due_date ?? todayKey)}` : 'Due today'}
        </p>
        <PriorityPill priority={task.priority} />
      </div>
      <p className="mt-1 text-[15px] font-medium leading-snug text-[color:var(--text)] [overflow-wrap:anywhere]">{task.title}</p>
    </Link>
  )
}

function QuoteAttentionCard({ quote }: { quote: DailyBriefQuote }) {
  return (
    <Link
      href={`/quotes/${quote.id}`}
      className="block min-w-0 os-card p-4 transition hover:-translate-y-0.5 hover:border-[color:var(--accent)] hover:bg-[var(--surface-2)]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[color:var(--text)]">{quote.account_name ?? 'Unassigned account'}</p>
          <p className="mt-2 text-sm text-[color:var(--text-2)]">{quote.title}</p>
          {quote.summary ? <p className="mt-2 text-sm text-[color:var(--text-3)]">{quote.summary}</p> : null}
        </div>
        <StatusBadge status={quote.status} kind="quote" />
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 text-xs text-[color:var(--text-2)]">
        <span>{formatShortDate(quote.created_at)}</span>
        <span>{quote.status === 'review' ? 'Ready to send' : 'Not yet reviewed'}</span>
      </div>
    </Link>
  )
}

function TimelineTask({ task }: { task: DailyBriefTask }) {
  return (
    // min-w-0 + flex-1 let the title truncate. Without them a long title's
    // nowrap width became the day grid's minimum, which widened the whole page.
    <div className="flex min-w-0 items-center gap-2 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[color:var(--text-2)]">
      <span className="min-w-0 flex-1 truncate text-[color:var(--text-2)]">{task.title}</span>
    </div>
  )
}

function TimelineEvent({ event }: { event: DailyBriefCalendarEvent }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[color:var(--text-2)]">
      <span className="inline-flex h-2 w-2 shrink-0 rounded-pill bg-[color:var(--accent)]" />
      <span className="min-w-0 flex-1 truncate">{event.title}</span>
      <span className="shrink-0 text-[color:var(--text-3)]">{event.all_day ? 'All day' : formatEventTime(event.start_at)}</span>
    </div>
  )
}

interface DailyBriefClientProps {
  today: string
  initialData: DailyBriefData
  /** Full-width blocks between the page header and the columns (the Claude activity strip). */
  top?: ReactNode
  /** Server-rendered blocks at the head of the main column (cash). */
  lead?: ReactNode
  /** Server-rendered blocks for the second column (portfolio, open project tasks). */
  aside?: ReactNode
}

// The page is one column until its own width reaches 600px, then two. This is a
// container query, not a viewport one, so it tracks the space the page actually
// has: an unfolded foldable gets two columns, a laptop with the full sidebar
// open still gets two, and a narrow window stays at one.
const SECTION = 'os-card p-4 sm:p-5'
const COUNT_PILL = 'shrink-0 rounded-pill border border-[color:var(--border)] bg-[var(--surface-2)] px-3 py-1 text-xs font-medium text-[color:var(--text-2)]'

export default function DailyBriefClient({ today, initialData, top, lead, aside }: DailyBriefClientProps) {
  const [data, setData] = useState(initialData)
  const [pendingTaskIds, setPendingTaskIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  // Completing a task just removes its row, which is silent for screen readers.
  const [statusMessage, setStatusMessage] = useState('')

  const todayDate = useMemo(() => new Date(`${today}T00:00:00`), [today])

  const summary = useMemo(() => {
    const urgentActions = pluralize(data.actionRequired.length, 'urgent action', 'urgent actions')
    const totalToday = pluralize(
      data.actionRequired.length + data.todayTasks.length,
      'task today',
      'tasks today'
    )
    const quotes = `${data.quotesAttention.length} ${
      data.quotesAttention.length === 1 ? 'quote needs attention' : 'quotes need attention'
    }`

    return `${urgentActions} · ${totalToday} · ${quotes}`
  }, [data.actionRequired.length, data.quotesAttention.length, data.todayTasks.length])

  /**
   * Tone escalates with the state of the queue, the same way HoursBar escalates
   * from a neutral percentage to "+3.2h over". A brief that reads identically
   * on a clear day and a burning one is not telling you anything.
   */
  const pressure = useMemo(() => {
    const overdue = data.actionRequired.filter((t) => isOverdue(t, today)).length
    if (overdue > 0) return { tone: 'over' as const, label: pluralize(overdue, 'item overdue', 'items overdue') }
    if (data.actionRequired.length > 0) return { tone: 'due' as const, label: 'On top of it, nothing overdue' }
    return { tone: 'clear' as const, label: 'Queue clear' }
  }, [data.actionRequired, today])

  const statItems = useMemo(
    () => [
      {
        label: 'Urgent',
        value: data.actionRequired.length,
        tone:
          data.actionRequired.length > 0
            ? 'border-[color:var(--red-dim)] bg-[var(--red-dim)] text-[color:var(--red-strong)]'
            : 'border-[color:var(--border)] bg-[var(--surface-2)] text-[color:var(--text-2)]',
      },
      {
        label: 'Today',
        value: data.actionRequired.length + data.todayTasks.length,
        tone: 'border-[color:var(--accent-dim)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
      },
      {
        label: 'Quotes',
        value: data.quotesAttention.length,
        tone:
          data.quotesAttention.length > 0
            ? 'border-[color:var(--amber-dim)] bg-[var(--amber-dim)] text-[color:var(--amber-strong)]'
            : 'border-[color:var(--border)] bg-[var(--surface-2)] text-[color:var(--text-2)]',
      },
    ],
    [data.actionRequired.length, data.quotesAttention.length, data.todayTasks.length]
  )

  async function handleComplete(taskId: string) {
    if (pendingTaskIds.includes(taskId)) {
      return
    }

    const previousData = data
    const completedTitle =
      data.todayTasks.find((task) => task.id === taskId)?.title ??
      data.weekAhead.flatMap((day) => day.tasks).find((task) => task.id === taskId)?.title ??
      'Task'
    setError(null)
    setStatusMessage('')
    setPendingTaskIds((current) => [...current, taskId])
    setData((current) => ({
      ...current,
      todayTasks: current.todayTasks.filter((task) => task.id !== taskId),
      weekAhead: current.weekAhead.map((day) => ({
        ...day,
        tasks: day.tasks.filter((task) => task.id !== taskId),
      })),
    }))

    try {
      const result = await completeTask(taskId)
      if (result.error) throw new Error(result.error)
      setStatusMessage(`${completedTitle} marked complete.`)
      // Closing the loop. The app used to acknowledge a completed task by
      // silently removing its row — clearing the last one of the day is the
      // single best moment this product has, and it was going unremarked.
      const remaining =
        previousData.todayTasks.length -
        1 +
        previousData.actionRequired.length
      if (remaining <= 0) {
        toast.success('That’s the day cleared.', {
          description: 'Nothing else is due today. Everything left is ahead of you, not behind.',
          duration: 6000,
        })
      } else {
        toast.success(`${completedTitle} done`, {
          description: pluralize(remaining, 'item still due today', 'items still due today'),
        })
      }
    } catch (completeError) {
      setData(previousData)
      const message = completeError instanceof Error ? completeError.message : 'Failed to complete task'
      setError(message)
      toast.error(message)
    } finally {
      setPendingTaskIds((current) => current.filter((id) => id !== taskId))
    }
  }

  return (
    <div className="@container space-y-4 sm:space-y-6">
      <PageHeader
        eyebrow="Daily brief"
        title={formatLongDate(todayDate)}
        description={
          <>
            {summary}
            {/* The one orange on this screen: the overdue count, as a filled
                badge with navy type (6.37:1). Orange type on white is not allowed. */}
            <span
              className={
                pressure.tone === 'over'
                  ? 'ml-3 inline-flex items-center rounded-pill bg-[var(--orange)] px-2 py-0.5 align-middle text-[11px] font-semibold text-[var(--navy)]'
                  : `tag-chip ml-3 align-middle ${pressure.tone === 'due' ? 'amber' : 'emerald'}`
              }
            >
              {pressure.label}
            </span>
          </>
        }
      />

      {top}

      <div className="grid grid-cols-1 items-start gap-4 sm:gap-6 @min-[600px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="@container min-w-0 space-y-4 sm:space-y-6">
      {lead}

      {/* Three small tiles in one row at every width. They used to stack into
          three full-width cards on a phone, a screen of numbers before any task. */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {statItems.map((item) => (
          <div key={item.label} className={`min-w-0 rounded-card border px-3 py-3 sm:px-4 ${item.tone}`}>
            <p className="os-label truncate text-inherit!">{item.label}</p>
            <p className="stat-value mt-1 text-inherit!">{item.value}</p>
          </div>
        ))}
      </div>

      <section className={SECTION}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="os-eyebrow text-[color:var(--accent-strong)]">Priority queue</p>
            <h2 className="os-section-title">Action required</h2>
          </div>
          <span className={COUNT_PILL}>
            {data.actionRequired.length}
          </span>
        </div>
        <p className="text-sm text-[color:var(--text-2)]">Urgent and high-priority tasks due today or already overdue.</p>

        <div className="mt-4 space-y-2 sm:space-y-3">
          {data.actionRequired.length === 0 ? (
            <p className="rounded-card border border-dashed border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[color:var(--text-2)]">
              Nothing urgent today. The immediate queue is clear.
            </p>
          ) : (
            data.actionRequired.map((task) => <ActionRequiredRow key={task.id} task={task} todayKey={today} />)
          )}
        </div>
      </section>

      {data.quotesAttention.length > 0 ? (
        <section className={SECTION}>
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <p className="os-eyebrow text-[color:var(--accent-strong)]">Commercial</p>
              <h2 className="os-section-title">Quotes needing attention</h2>
            </div>
            <span className={COUNT_PILL}>
              {data.quotesAttention.length}
            </span>
          </div>
          <p className="text-sm text-[color:var(--text-2)]">Drafts and reviews that still need movement.</p>

          <div className="mt-4 grid grid-cols-1 gap-3">
            {data.quotesAttention.map((quote) => (
              <QuoteAttentionCard key={quote.id} quote={quote} />
            ))}
          </div>
        </section>
      ) : null}

      <section className={SECTION}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="os-eyebrow text-[color:var(--accent-strong)]">Execution</p>
            <h2 className="os-section-title">Today&apos;s remaining tasks</h2>
          </div>
          <span className={COUNT_PILL}>
            {data.todayTasks.length}
          </span>
        </div>
        <p className="text-sm text-[color:var(--text-2)]">Everything due today outside the urgent queue.</p>

        <div className="mt-4 space-y-2 sm:space-y-3">
          {data.todayTasks.length === 0 ? (
            <p className="rounded-card border border-dashed border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[color:var(--text-2)]">
              No remaining tasks due today.
            </p>
          ) : (
            data.todayTasks.map((task) => (
              <div
                key={task.id}
                className="flex items-start gap-3 os-card p-3 sm:gap-4 sm:p-4"
              >
                <button
                  type="button"
                  onClick={() => void handleComplete(task.id)}
                  disabled={pendingTaskIds.includes(task.id)}
                  aria-label={`Mark ${task.title} complete`}
                  className={`mt-0.5 h-5 w-5 rounded-pill border transition hover:border-[color:var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
                    pendingTaskIds.includes(task.id)
                      ? 'border-[color:var(--emerald)] bg-[var(--emerald-dim)] ring-4 ring-[color:var(--emerald-dim)]'
                      : 'border-[color:var(--border-light)]'
                  }`}
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <Link href={getTaskHref(task.id)} className="font-medium text-[color:var(--text)] transition hover:text-[color:var(--accent-strong)]">
                        {task.title}
                      </Link>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[color:var(--text-2)]">
                        <span>Due today</span>
                      </div>
                    </div>
                    {task.priority !== 'low' ? <PriorityPill priority={task.priority} /> : null}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className={SECTION}>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="os-eyebrow text-[color:var(--accent-strong)]">Calendar</p>
            <h2 className="os-section-title">This week</h2>
          </div>
          <span className={COUNT_PILL}>
            {data.weekAhead.length} days
          </span>
        </div>
        <p className="text-sm text-[color:var(--text-2)]">Due dates and calendar events from today through the next seven days.</p>

        <div className="mt-4 space-y-2 sm:space-y-3">
          {data.weekAhead.map((day: DailyBriefDay) => {
            const isToday = day.date === today

            return (
              <div
                key={day.date}
                className={`grid grid-cols-1 gap-2 rounded-card border px-3 py-3 sm:px-4 @lg:grid-cols-[104px_minmax(0,1fr)] @lg:gap-6 ${
                  isToday
                    ? 'border-[color:var(--accent-dim)] bg-[var(--accent-dim)]'
                    : 'border-[color:var(--border)] bg-[var(--surface-2)]'
                }`}
              >
                <div className="flex items-baseline gap-2 @lg:block @lg:space-y-1">
                  <span
                    className={`inline-flex rounded-pill px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] ${
                      isToday
                        ? 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)] ring-1 ring-[color:var(--accent)]'
                        : 'bg-[var(--surface-3)] text-[color:var(--text-2)]'
                    }`}
                  >
                    {formatTimelineDate(day.date)}
                  </span>
                  <p className="text-xs text-[color:var(--text-2)]">{formatCompactDate(day.date)}</p>
                </div>

                <div className="min-w-0 space-y-2">
                  {day.tasks.length === 0 && day.events.length === 0 ? (
                    <p className="rounded-card border border-dashed border-[color:var(--border)] px-3 py-2 text-sm text-[color:var(--text-2)]">
                      Nothing scheduled
                    </p>
                  ) : (
                    <>
                      {day.tasks.map((task) => (
                        <TimelineTask key={task.id} task={task} />
                      ))}
                      {day.events.map((event) => (
                        <TimelineEvent key={event.id} event={event} />
                      ))}
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </section>
      </div>

      {aside ? <div className="@container min-w-0 space-y-4 sm:space-y-6">{aside}</div> : null}
      </div>

      {/* Live regions stay mounted and out of flow so later changes are announced. */}
      <p role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </p>
      <p role="alert" aria-live="assertive" className="sr-only">
        {error}
      </p>
      {error ? (
        <div className="rounded-card border border-[color:var(--red-dim)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[color:var(--red-strong)]">
          {error}
        </div>
      ) : null}
    </div>
  )
}