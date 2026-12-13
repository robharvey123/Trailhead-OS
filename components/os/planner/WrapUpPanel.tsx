'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { logBlockTime, pushTaskToTomorrow, pushTasksToTomorrow } from '@/app/(os)/today/actions'
import { isLoggable, planTaskIds } from '@/lib/planner/auto-rules'
import type { DayPlanBlockRow } from '@/lib/planner/service'
import { durationLabel } from '@/lib/planner/settings'
import { clock } from './blockStyle'

function blockMinutes(b: DayPlanBlockRow): number {
  return Math.max(5, Math.round((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000))
}

/**
 * End of the day: what got done, what is still open (it goes first in the next
 * plan by itself, or move it to tomorrow), and client time to log to the
 * engagement's timesheet in one tap.
 */
export default function WrapUpPanel({
  dateKey,
  blocks,
  openTaskIds,
  onClose,
}: {
  dateKey: string
  blocks: DayPlanBlockRow[]
  openTaskIds: string[]
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [minutes, setMinutes] = useState<Record<string, number>>({})
  const [moved, setMoved] = useState<Set<string>>(new Set())

  const open = new Set(openTaskIds)
  const titles = new Map<string, { title: string; href: string }>()
  for (const b of blocks) {
    if (b.task_id) titles.set(b.task_id, { title: b.title, href: `/my-work/${b.task_id}` })
    for (const i of Array.isArray(b.items) ? b.items : []) if (i.id && i.type !== 'link') titles.set(i.id, { title: i.title, href: i.href })
  }
  const planned = planTaskIds(blocks)
  const stillOpen = planned.filter((id) => open.has(id) && !moved.has(id))
  const done = planned.filter((id) => !open.has(id)).length
  const loggable = blocks.filter((b) => isLoggable(b)).sort((a, b) => a.start_at.localeCompare(b.start_at))
  const toLog = loggable.filter((b) => !b.time_entry_id).reduce((n, b) => n + blockMinutes(b), 0)

  function run<T extends { error?: string }>(fn: () => Promise<T>, ok: (res: T) => string) {
    startTransition(async () => {
      const res = await fn()
      if (res.error) toast.error(res.error)
      else {
        toast.success(ok(res))
        router.refresh()
      }
    })
  }

  function log(b: DayPlanBlockRow) {
    const m = minutes[b.id] ?? blockMinutes(b)
    run(() => logBlockTime(b.id, m), () => `Logged ${durationLabel(m)}`)
  }

  function tomorrow(id: string) {
    setMoved((s) => new Set(s).add(id))
    run(() => pushTaskToTomorrow(id, dateKey), () => 'Moved to tomorrow')
  }

  function allTomorrow() {
    const ids = [...stillOpen]
    setMoved((s) => new Set([...s, ...ids]))
    run(() => pushTasksToTomorrow(ids, dateKey), (r) => `Moved ${r.moved ?? ids.length} to tomorrow`)
  }

  return (
    <section className="os-card min-w-0 p-4" aria-label="Wrap up">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="m-0 text-base font-semibold text-[var(--text)]">Wrap up</h2>
          <p className="m-0 mt-0.5 text-sm text-[var(--text-2)]">
            {done} done{stillOpen.length ? `, ${stillOpen.length} still open` : ''}
            {toLog ? `, ${durationLabel(toLog)} of client time to log` : ''}.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Hide</button>
      </div>

      <div className="mt-3 grid min-w-0 gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <h3 className="os-label m-0">Client time</h3>
          {loggable.length ? (
            <ul className="m-0 mt-1 list-none divide-y divide-[var(--border)] p-0">
              {loggable.map((b) => (
                <li key={b.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate text-[13px] font-medium text-[var(--text)]">{b.title}</p>
                    <p className="m-0 truncate text-[11px] text-[var(--text-3)]">
                      {clock(b.start_at)} to {clock(b.end_at)}
                      {b.detail ? ` · ${b.detail}` : ''}
                    </p>
                  </div>
                  {b.time_entry_id ? (
                    <span className="tag-chip green shrink-0">Logged</span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <label className="sr-only" htmlFor={`min-${b.id}`}>Minutes</label>
                      <input
                        id={`min-${b.id}`}
                        type="number"
                        min={5}
                        max={720}
                        step={15}
                        className="os-input w-20 py-1 text-sm"
                        value={minutes[b.id] ?? blockMinutes(b)}
                        onChange={(e) => setMinutes((m) => ({ ...m, [b.id]: Number(e.target.value) }))}
                      />
                      <span className="text-xs text-[var(--text-3)]">min</span>
                      <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => log(b)}>Log</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 mt-1 text-xs text-[var(--text-3)]">No client blocks on this plan.</p>
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="os-label m-0">Still open</h3>
            {stillOpen.length > 1 ? (
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={allTomorrow}>Move all to tomorrow</button>
            ) : null}
          </div>
          {stillOpen.length ? (
            <>
              <ul className="m-0 mt-1 list-none divide-y divide-[var(--border)] p-0">
                {stillOpen.map((id) => {
                  const t = titles.get(id)
                  return (
                    <li key={id} className="flex min-w-0 items-center gap-2 py-2">
                      <Link href={t?.href ?? `/my-work/${id}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text)] no-underline hover:underline">
                        {t?.title ?? 'Task'}
                      </Link>
                      <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={pending} onClick={() => tomorrow(id)}>Tomorrow</button>
                    </li>
                  )
                })}
              </ul>
              <p className="m-0 mt-2 text-[11px] text-[var(--text-3)]">Leave them and they go first in the next plan anyway. Tomorrow moves the due date.</p>
            </>
          ) : (
            <p className="m-0 mt-1 text-xs text-[var(--text-3)]">Everything planned got done.</p>
          )}
        </div>
      </div>
    </section>
  )
}
