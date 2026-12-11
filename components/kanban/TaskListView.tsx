'use client'

import { useState } from 'react'
import Link from 'next/link'
import { labelColor } from '@/lib/tags'
import { dueLabel, londonTodayKey } from '@/lib/tasks/dates'
import type { TaskGroup } from '@/lib/tasks/grouping'
import { ENGAGEMENT_TASK_STATUS_COLOURS, ENGAGEMENT_TASK_STATUS_LABELS, type EngagementTaskWithRelations } from '@/lib/types'

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
}

function fmtMinutes(m: number): string {
  const h = m / 60
  return h >= 10 ? `${Math.round(h)}h` : `${Math.round(h * 10) / 10}h`
}

/**
 * Grouped task rows: the List, By due date and By phase views on the
 * engagement and project Tasks tabs. Rows open the task page, like cards do.
 */
export default function TaskListView({
  groups,
  minutesByTask,
  fromPath,
  showProject = false,
  emptyText = 'No tasks match.',
}: {
  groups: TaskGroup<EngagementTaskWithRelations>[]
  minutesByTask?: Record<string, number>
  fromPath?: string
  /** Show the project on each row (engagement-wide lists). */
  showProject?: boolean
  emptyText?: string
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const today = londonTodayKey()

  if (groups.length === 0) {
    return <p className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-10 text-center text-sm text-[color:var(--text-3)]">{emptyText}</p>
  }

  return (
    <div className="space-y-4">
      {groups.map((g) => {
        const expanded = open[g.key] ?? !g.collapsed
        return (
          <section key={g.key} className="overflow-hidden rounded-card border border-[color:var(--border)] bg-[var(--surface)]">
            <button
              type="button"
              onClick={() => setOpen((o) => ({ ...o, [g.key]: !expanded }))}
              aria-expanded={expanded}
              className="flex w-full items-center justify-between gap-3 bg-[var(--surface-2)] px-4 py-2.5 text-left"
            >
              <span className="text-sm font-semibold text-[color:var(--text)]">
                <span aria-hidden className="mr-1.5 inline-block w-3 text-[color:var(--text-3)]">{expanded ? '▾' : '▸'}</span>
                {g.label}
              </span>
              <span className="text-xs tabular-nums text-[color:var(--text-3)]">{g.tasks.length}</span>
            </button>
            {expanded ? (
              <ul className="divide-y divide-[color:var(--border)]">
                {g.tasks.map((t) => {
                  const late = t.due_date != null && t.due_date < today && t.status !== 'done' && t.status !== 'cancelled'
                  const mins = minutesByTask?.[t.id] ?? 0
                  return (
                    <li key={t.id}>
                      <Link
                        href={`/my-work/${t.id}${fromPath ? `?from=${encodeURIComponent(fromPath)}` : ''}`}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 hover:bg-[var(--surface-2)] sm:flex-nowrap"
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-pill"
                          style={{ background: ENGAGEMENT_TASK_STATUS_COLOURS[t.status] }}
                          title={ENGAGEMENT_TASK_STATUS_LABELS[t.status]}
                        />
                        <span className="min-w-0 flex-1 basis-[calc(100%-1.5rem)] sm:basis-0">
                          <span className={`block text-sm line-clamp-2 sm:line-clamp-none sm:truncate ${t.status === 'done' ? 'text-[color:var(--text-3)] line-through' : 'text-[color:var(--text)]'}`}>{t.title}</span>
                          {showProject && t.project?.name ? <span className="block truncate text-xs text-[color:var(--text-3)]">{t.project.name}</span> : null}
                        </span>
                        <span className="ml-[22px] flex flex-1 flex-wrap gap-1 sm:ml-0 sm:max-w-[40%] sm:flex-none sm:justify-end">
                          {t.labels.slice(0, 3).map((l) => {
                            const c = labelColor(l)
                            return (
                              <span key={l} className="rounded-pill px-2 py-px text-[11px] font-semibold" style={{ background: c.bg, color: c.fg, border: `1px solid ${c.border}` }}>
                                {l}
                              </span>
                            )
                          })}
                          {t.labels.length > 3 ? <span className="text-[11px] text-[color:var(--text-3)]">+{t.labels.length - 3}</span> : null}
                        </span>
                        <span className={`${mins ? '' : 'hidden sm:block'} w-12 shrink-0 text-right text-xs tabular-nums text-[color:var(--text-3)]`}>{mins ? fmtMinutes(mins) : ''}</span>
                        <span className={`w-20 shrink-0 text-right text-xs tabular-nums ${late ? 'font-semibold text-[color:var(--red-strong)]' : 'text-[color:var(--text-3)]'}`}>
                          {t.due_date ? dueLabel(t.due_date, today) : 'No date'}
                        </span>
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-[var(--surface-3)] text-[10px] font-semibold text-[color:var(--text-2)]"
                          title={t.assignee?.full_name ?? 'Unassigned'}
                        >
                          {t.assignee?.full_name ? initials(t.assignee.full_name) : '-'}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
