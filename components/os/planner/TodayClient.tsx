'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Modal from '@/components/ui/Modal'
import PageHeader from '@/components/ui/PageHeader'
import {
  moveBlock,
  planDayAction,
  pushTaskToTomorrow,
  removeBlock,
  setBlockDone,
  setBlockLocked,
  setBlockTimes,
  setItemDone,
} from '@/app/(os)/today/actions'
import type { DayPlanBlockRow, DayPlanRow } from '@/lib/planner/service'
import { durationLabel, fromMinutes } from '@/lib/planner/settings'
import { minutesOnDay } from '@/lib/planner/time'
import { addDays } from '@/lib/tasks/dates'
import { BLOCK_STYLE, clock } from './blockStyle'
import WrapUpPanel from './WrapUpPanel'
import PlannerChat from './PlannerChat'

const PX = 1.5 // pixels per minute on the timeline
const SNAP = 5
const GUTTER = 'pl-14 sm:pl-16'

type Drag = {
  id: string
  mode: 'move' | 'resize'
  pointerId: number
  originY: number
  origStart: number
  origEnd: number
  moved: boolean
}

function dayTitle(dateKey: string, todayKey: string): string {
  const d = new Date(`${dateKey}T12:00:00Z`)
  const label = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  if (dateKey === todayKey) return `Today, ${label}`
  if (dateKey === addDays(todayKey, 1)) return `Tomorrow, ${label}`
  return label
}

/** Side-by-side lanes for blocks that overlap (a meeting you dragged something onto). */
function layoutLanes(rows: { id: string; start: number; end: number }[]) {
  const out = new Map<string, { lane: number; lanes: number }>()
  const sorted = [...rows].sort((a, b) => a.start - b.start || b.end - a.end)
  let cluster: { id: string; end: number; lane: number }[] = []
  let clusterEnd = -1
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1))
    for (const c of cluster) out.set(c.id, { lane: c.lane, lanes })
    cluster = []
  }
  for (const r of sorted) {
    if (r.start >= clusterEnd && cluster.length) flush()
    const busy = new Set(cluster.filter((c) => c.end > r.start).map((c) => c.lane))
    let lane = 0
    while (busy.has(lane)) lane++
    cluster.push({ id: r.id, end: r.end, lane })
    clusterEnd = Math.max(clusterEnd, r.end)
  }
  if (cluster.length) flush()
  return out
}

export interface TodayClientProps {
  dateKey: string
  todayKey: string
  nowIso: string
  plan: DayPlanRow | null
  blocks: DayPlanBlockRow[]
  needsSql: boolean
  calendarChanged: boolean
  dayStart: number
  dayEnd: number
  /** Tasks on this plan still open in the task list. */
  openTaskIds: string[]
  /** Show the wrap-up: past days, after the working day, or from the evening push. */
  wrapOpen: boolean
  autoPlan: boolean
  morningAt: string
}

export default function TodayClient(props: TodayClientProps) {
  const { dateKey, todayKey, plan, needsSql, calendarChanged, dayStart, dayEnd } = props
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [blocks, setBlocks] = useState(props.blocks)
  const [nowMs, setNowMs] = useState(() => new Date(props.nowIso).getTime())
  const [preview, setPreview] = useState<{ id: string; start: number; end: number } | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  // The menu sits outside the timeline, fixed to the button, so short blocks never clip it.
  const [menuPos, setMenuPos] = useState<{ style: React.CSSProperties } | null>(null)
  const [editing, setEditing] = useState<{ id: string; start: string; end: string } | null>(null)
  const [hiddenItems, setHiddenItems] = useState<Set<string>>(new Set())
  const [wrap, setWrap] = useState(props.wrapOpen)
  const drag = useRef<Drag | null>(null)
  const isToday = dateKey === todayKey
  const menuBlock = menuFor ? blocks.find((x) => x.id === menuFor) ?? null : null

  // Fresh server data (after a refresh) replaces the optimistic copy.
  const [source, setSource] = useState(props.blocks)
  if (source !== props.blocks) {
    setSource(props.blocks)
    setBlocks(props.blocks)
  }
  useEffect(() => {
    if (!menuFor) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.target instanceof Element && e.target.closest('[data-block-menu]')) return
      setMenuFor(null)
    }
    const dismiss = () => setMenuFor(null)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [menuFor])
  useEffect(() => {
    if (!isToday) return
    const t = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [isToday])

  const rows = useMemo(
    () =>
      blocks.map((b) => {
        const start = minutesOnDay(b.start_at, dateKey)
        const end = minutesOnDay(b.end_at, dateKey)
        return preview?.id === b.id ? { ...b, start: preview.start, end: preview.end } : { ...b, start, end }
      }),
    [blocks, dateKey, preview]
  )

  const nowMin = isToday ? minutesOnDay(new Date(nowMs).toISOString(), dateKey) : null
  const rangeStart = Math.max(0, Math.floor(Math.min(dayStart, ...rows.map((r) => r.start)) / 60) * 60)
  const rangeEnd = Math.min(1440, Math.ceil(Math.max(dayEnd, ...rows.map((r) => r.end)) / 60) * 60)
  const height = (rangeEnd - rangeStart) * PX
  const lanes = useMemo(() => layoutLanes(rows), [rows])

  const stats = plan?.stats ?? {}
  const statLine = plan
    ? [
        stats.meetings ? `${durationLabel(stats.meetings)} meetings` : null,
        stats.sales ? `${durationLabel(stats.sales)} sales` : null,
        stats.client ? `${durationLabel(stats.client)} work` : null,
        stats.free != null ? `${durationLabel(stats.free)} free` : null,
      ].filter(Boolean).join(' · ')
    : null

  function refresh() {
    router.refresh()
  }

  function run(fn: () => Promise<{ error?: string }>, ok?: string) {
    startTransition(async () => {
      const res = await fn()
      if (res.error) toast.error(res.error)
      else if (ok) toast.success(ok)
      refresh()
    })
  }

  function plan_() {
    startTransition(async () => {
      const res = await planDayAction(dateKey)
      if (res.error) {
        toast.error(res.error)
        return
      }
      const extra = res.overflow ? ` ${res.overflow} didn't fit.` : ''
      toast.success(`${plan ? 'Replanned' : 'Planned'}: ${res.blocks} block${res.blocks === 1 ? '' : 's'}.${extra}`)
      refresh()
    })
  }

  // ── Drag to move or resize ────────────────────────────────────────────────
  function onPointerDown(e: ReactPointerEvent<HTMLElement>, id: string, mode: Drag['mode'], start: number, end: number) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, mode, pointerId: e.pointerId, originY: e.clientY, origStart: start, origEnd: end, moved: false }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const delta = Math.round((e.clientY - d.originY) / PX / SNAP) * SNAP
    if (!delta && !d.moved) return
    d.moved = true
    if (d.mode === 'move') {
      const len = d.origEnd - d.origStart
      const start = Math.max(rangeStart, Math.min(rangeEnd - len, d.origStart + delta))
      setPreview({ id: d.id, start, end: start + len })
    } else {
      setPreview({ id: d.id, start: d.origStart, end: Math.max(d.origStart + 10, Math.min(rangeEnd, d.origEnd + delta)) })
    }
  }

  function onPointerUp(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    const p = preview
    if (!d.moved || !p || p.id !== d.id || (p.start === d.origStart && p.end === d.origEnd)) {
      setPreview(null)
      return
    }
    const b = blocks.find((x) => x.id === d.id)
    if (!b) return
    const startIso = new Date(new Date(b.start_at).getTime() + (p.start - d.origStart) * 60_000).toISOString()
    const endIso = new Date(new Date(b.end_at).getTime() + (p.end - d.origEnd) * 60_000).toISOString()
    setBlocks((all) => all.map((x) => (x.id === d.id ? { ...x, start_at: startIso, end_at: endIso, locked: true } : x)))
    setPreview(null)
    startTransition(async () => {
      const res = await moveBlock(d.id, startIso, endIso)
      if (res.error) toast.error(res.error)
      refresh()
    })
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  function toggleDone(b: DayPlanBlockRow) {
    const done = b.status !== 'done'
    setBlocks((all) => all.map((x) => (x.id === b.id ? { ...x, status: done ? 'done' : 'planned' } : x)))
    run(() => setBlockDone(b.id, done))
  }

  function toggleLock(b: DayPlanBlockRow) {
    setBlocks((all) => all.map((x) => (x.id === b.id ? { ...x, locked: !b.locked } : x)))
    run(() => setBlockLocked(b.id, !b.locked))
  }

  function push(taskId: string, title: string) {
    setHiddenItems((h) => new Set(h).add(taskId))
    startTransition(async () => {
      const res = await pushTaskToTomorrow(taskId, dateKey)
      if (res.error) {
        toast.error(res.error)
        setHiddenItems((h) => { const n = new Set(h); n.delete(taskId); return n })
      } else {
        const to = res.to ? new Date(`${res.to}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'tomorrow'
        toast.success(`Moved to ${to}: ${title}`)
      }
      refresh()
    })
  }

  function tickItem(taskId: string, title: string) {
    setHiddenItems((h) => new Set(h).add(taskId))
    startTransition(async () => {
      const res = await setItemDone(taskId, true)
      if (res.error) {
        toast.error(res.error)
        setHiddenItems((h) => { const n = new Set(h); n.delete(taskId); return n })
        return
      }
      toast.success(`Done: ${title}`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            setHiddenItems((h) => { const n = new Set(h); n.delete(taskId); return n })
            await setItemDone(taskId, false)
            refresh()
          },
        },
      })
      refresh()
    })
  }

  function remove(b: DayPlanBlockRow) {
    setBlocks((all) => all.filter((x) => x.id !== b.id))
    run(() => removeBlock(b.id), `Removed: ${b.title}`)
  }

  function saveTimes() {
    if (!editing) return
    const e = editing
    setEditing(null)
    run(() => setBlockTimes(e.id, dateKey, e.start, e.end))
  }

  const overflow = (plan?.overflow ?? []).filter((o) => !hiddenItems.has(o.taskId))
  const allDay = stats.allDay ?? []
  const hours: number[] = []
  for (let m = rangeStart; m <= rangeEnd; m += 60) hours.push(m)

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="My day"
        title={dayTitle(dateKey, todayKey)}
        description={
          plan
            ? `${statLine || 'Planned'}. Last planned ${clock(plan.generated_at)}.`
            : props.autoPlan && !needsSql
              ? `Plans itself at ${props.morningAt} on work days. Meetings and follow-ups fixed, sales time protected, then work blocks per project.`
              : 'Meetings and follow-ups fixed, sales time protected, then work blocks per project.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-pill border border-[var(--border-light)] bg-[var(--bg)]">
              <Link href={`/today?date=${addDays(dateKey, -1)}`} className="px-3 py-1.5 text-sm text-[var(--text-2)] no-underline hover:text-[var(--text)]" aria-label="Previous day">‹</Link>
              {isToday ? (
                <span className="px-1 text-xs font-semibold text-[var(--text-3)]">Today</span>
              ) : (
                <Link href="/today" className="px-1 text-xs font-semibold text-[var(--accent-strong)] no-underline">Today</Link>
              )}
              <Link href={`/today?date=${addDays(dateKey, 1)}`} className="px-3 py-1.5 text-sm text-[var(--text-2)] no-underline hover:text-[var(--text)]" aria-label="Next day">›</Link>
            </div>
            <Link href="/settings/planner" className="btn btn-secondary btn-sm">Settings</Link>
            {plan && blocks.length && !wrap ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWrap(true)}>Wrap up</button>
            ) : null}
            <button type="button" className="btn btn-primary btn-sm" disabled={pending || needsSql} onClick={plan_}>
              {pending ? 'Planning…' : !plan ? 'Plan my day' : isToday ? 'Replan from now' : 'Replan day'}
            </button>
          </div>
        }
      />

      {needsSql ? (
        <div role="alert" className="rounded-card border border-[var(--amber)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[var(--amber-strong)]">
          The day planner needs its database tables. Run <code>supabase/migrations/20261213200000_day_planner.sql</code> in the Supabase SQL editor, then come back.
        </div>
      ) : null}

      {plan && calendarChanged ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-[var(--border-light)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[var(--text-2)]">
          <span>Your calendar has changed since this plan.</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={plan_}>{isToday ? 'Replan from now' : 'Replan'}</button>
        </div>
      ) : null}

      {plan?.warnings?.length ? (
        <ul className="m-0 list-none space-y-1 rounded-card border border-[color-mix(in_srgb,var(--amber)_45%,var(--bg))] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">
          {plan.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      ) : null}

      {plan && wrap && blocks.length ? (
        <WrapUpPanel dateKey={dateKey} blocks={blocks} openTaskIds={props.openTaskIds} onClose={() => setWrap(false)} />
      ) : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="os-card min-w-0 overflow-hidden p-3 sm:p-4" aria-label="Timeline">
          {allDay.length ? (
            <div className={`mb-3 flex flex-wrap gap-1.5 ${GUTTER}`}>
              {allDay.map((a) => <span key={a.id} className="tag-chip grey">All day: {a.title}</span>)}
            </div>
          ) : null}

          {!plan && !needsSql ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <p className="m-0 max-w-md text-sm text-[var(--text-2)]">
                No plan for this day yet. It fixes your meetings and follow-ups, protects sales time, then blocks out the rest of the day for your projects and retainers.
              </p>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={plan_}>{pending ? 'Planning…' : 'Plan my day'}</button>
            </div>
          ) : plan ? (
            <div
              className="relative select-none"
              style={{ height }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { drag.current = null; setPreview(null) }}
            >
              {hours.map((m) => (
                <div key={m} className="pointer-events-none absolute inset-x-0" style={{ top: (m - rangeStart) * PX }}>
                  <div className="flex items-start gap-2">
                    <span className="w-12 -translate-y-2 text-right text-[11px] tabular-nums text-[var(--text-3)] sm:w-14">{fromMinutes(m)}</span>
                    <span className="mt-0 h-px flex-1 bg-[var(--border)]" />
                  </div>
                </div>
              ))}

              {nowMin != null && nowMin >= rangeStart && nowMin <= rangeEnd ? (
                <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: (nowMin - rangeStart) * PX }} aria-hidden="true">
                  <span className="w-12 -translate-y-px text-right text-[11px] font-semibold tabular-nums text-[var(--red)] sm:w-14">{fromMinutes(nowMin)}</span>
                  <span className="ml-2 h-0.5 flex-1 bg-[var(--red)]" />
                </div>
              ) : null}

              <div className={`absolute inset-y-0 left-0 right-0 ${GUTTER}`}>
                <div className="relative h-full">
                  {rows.map((b) => {
                    const lane = lanes.get(b.id) ?? { lane: 0, lanes: 1 }
                    const top = (b.start - rangeStart) * PX
                    const h = Math.max(18, (b.end - b.start) * PX - 2)
                    const style = BLOCK_STYLE[b.kind]
                    const done = b.status === 'done'
                    const past = nowMin != null && b.end <= nowMin
                    const movable = b.kind !== 'event'
                    const compact = h < 56
                    const items = (Array.isArray(b.items) ? b.items : []).filter((i) => !i.id || !hiddenItems.has(i.id))
                    const showItems = h >= 70 && items.length > 0
                    const dragging = preview?.id === b.id
                    return (
                      <div
                        key={b.id}
                        className={`group absolute overflow-hidden rounded-[8px] border ${style.card} ${done ? 'opacity-55' : past ? 'opacity-80' : ''} ${dragging ? 'z-30 shadow-[var(--shadow-lg)]' : 'z-10'}`}
                        style={{ top, height: h, left: `calc(${(lane.lane / lane.lanes) * 100}% + 2px)`, width: `calc(${100 / lane.lanes}% - 4px)` }}
                      >
                        <span className={`absolute inset-y-0 left-0 w-1 ${style.bar}`} aria-hidden="true" />
                        <div
                          className={`flex h-full min-w-0 flex-col pl-3 pr-2 ${compact ? 'justify-center py-0.5' : 'py-1.5'} ${movable ? 'cursor-grab active:cursor-grabbing' : ''}`}
                          onPointerDown={(e) => {
                            // Phones scroll with a drag, so only the grip moves a block there.
                            if (!movable || e.pointerType !== 'mouse') return
                            if ((e.target as HTMLElement).closest('a,button,input,label')) return
                            onPointerDown(e, b.id, 'move', b.start, b.end)
                          }}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {b.kind !== 'lunch' && b.kind !== 'event' && b.kind !== 'prep' ? (
                              <input
                                type="checkbox"
                                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                                checked={done}
                                onChange={() => toggleDone(b)}
                                aria-label={done ? `Mark ${b.title} not done` : `Mark ${b.title} done`}
                              />
                            ) : null}
                            <span className={`min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--text)] ${done ? 'line-through' : ''}`}>
                              {b.task_id && (b.kind === 'task' || b.kind === 'follow_up') ? (
                                <Link href={`/my-work/${b.task_id}`} className="text-inherit no-underline hover:underline">{b.title}</Link>
                              ) : b.kind === 'client' && (items.find((i) => i.type === 'link') || b.engagement_id) ? (
                                <Link href={items.find((i) => i.type === 'link')?.href ?? `/engagements/${b.engagement_id}`} className="text-inherit no-underline hover:underline">{b.title}</Link>
                              ) : b.title}
                            </span>
                            <span className={`shrink-0 text-[11px] tabular-nums text-[var(--text-3)] ${compact ? '' : 'hidden sm:inline'}`}>
                              {fromMinutes(b.start)}–{fromMinutes(b.end)}
                            </span>
                            {b.locked ? <span className="shrink-0 text-[11px]" title="Pinned: replanning leaves it here" aria-label="Pinned">📌</span> : null}
                            {movable ? (
                              <button
                                type="button"
                                className="flex h-6 w-6 shrink-0 touch-none items-center justify-center rounded text-[var(--text-3)] hover:bg-[var(--surface-2)] sm:hidden"
                                aria-label={`Drag to move ${b.title}`}
                                onPointerDown={(e) => onPointerDown(e, b.id, 'move', b.start, b.end)}
                              >
                                ⠿
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-3)] hover:bg-[var(--surface-2)]"
                              aria-label={`Options for ${b.title}`}
                              data-block-menu
                              aria-expanded={menuFor === b.id}
                              onClick={(e) => {
                                if (menuFor === b.id) { setMenuFor(null); return }
                                const r = e.currentTarget.getBoundingClientRect()
                                const right = Math.max(8, window.innerWidth - r.right)
                                const below = window.innerHeight - r.bottom > 230
                                setMenuPos({ style: below ? { top: r.bottom + 4, right } : { bottom: window.innerHeight - r.top + 4, right } })
                                setMenuFor(b.id)
                              }}
                            >
                              ⋯
                            </button>
                          </div>
                          {!compact && !b.detail ? (
                            <p className="m-0 mt-0.5 text-xs tabular-nums text-[var(--text-3)] sm:hidden">{fromMinutes(b.start)}–{fromMinutes(b.end)}</p>
                          ) : null}
                          {!compact && b.detail ? (
                            <p className="m-0 mt-0.5 truncate text-xs text-[var(--text-2)]">
                              <span className="tabular-nums sm:hidden">{fromMinutes(b.start)}–{fromMinutes(b.end)} · </span>
                              <span className="font-semibold text-[var(--text-3)]">{style.label}</span> · {b.detail}
                            </p>
                          ) : null}
                          {showItems ? (
                            <ul className="m-0 mt-1 min-h-0 list-none space-y-0.5 overflow-hidden p-0">
                              {items.map((i, idx) => (
                                <li key={`${i.id ?? i.href}-${idx}`} className="flex min-w-0 items-center gap-2 text-xs text-[var(--text-2)]">
                                  {i.type !== 'link' && i.id ? (
                                    <input
                                      type="checkbox"
                                      className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                                      onChange={() => tickItem(i.id as string, i.title)}
                                      aria-label={`Mark ${i.title} done`}
                                    />
                                  ) : (
                                    <span className="w-3.5 shrink-0 text-center text-[var(--text-3)]" aria-hidden="true">→</span>
                                  )}
                                  <Link href={i.href} className="min-w-0 flex-1 truncate text-inherit no-underline hover:text-[var(--accent-strong)] hover:underline">
                                    {i.title}{i.detail ? <span className="text-[var(--text-3)]"> · {i.detail}</span> : null}
                                  </Link>
                                  {i.minutes ? <span className="shrink-0 tabular-nums text-[var(--text-3)]">{durationLabel(i.minutes)}</span> : null}
                                  {i.type !== 'link' && i.id ? (
                                    <button
                                      type="button"
                                      className="shrink-0 rounded px-1 text-[11px] text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                                      onClick={() => push(i.id as string, i.title)}
                                      title="Push to the next work day"
                                    >
                                      Push
                                    </button>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                        {movable ? (
                          <div
                            className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize touch-none"
                            aria-hidden="true"
                            onPointerDown={(e) => onPointerDown(e, b.id, 'resize', b.start, b.end)}
                          />
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </section>

        <aside className="grid min-w-0 content-start gap-4">
          {!needsSql ? <PlannerChat dateKey={dateKey} /> : null}
          <section className="os-card min-w-0 p-4">
            <h2 className="m-0 flex items-center justify-between text-sm font-semibold text-[var(--text)]">
              Didn&apos;t fit
              {overflow.length ? <span className="tag-chip amber">{overflow.length}</span> : null}
            </h2>
            {overflow.length ? (
              <ul className="m-0 mt-2 list-none divide-y divide-[var(--border)] p-0">
                {overflow.map((o) => (
                  <li key={o.taskId} className="flex min-w-0 items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <Link href={o.href} className="block truncate text-[13px] font-medium text-[var(--text)] no-underline hover:underline">{o.title}</Link>
                      <p className="m-0 truncate text-[11px] text-[var(--text-3)]">
                        {durationLabel(o.minutes)}
                        {o.dueDate ? ` · due ${o.dueDate === dateKey ? 'today' : o.dueDate < dateKey ? 'overdue' : new Date(`${o.dueDate}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : ''}
                        {` · ${o.reason}`}
                      </p>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={pending} onClick={() => push(o.taskId, o.title)}>
                      Push
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 mt-2 text-xs text-[var(--text-3)]">{plan ? 'Every follow-up due today has a slot.' : 'Follow-ups with no free slot show here.'}</p>
            )}
          </section>

          <section className="os-card min-w-0 p-4 text-xs text-[var(--text-2)]">
            <h2 className="m-0 text-sm font-semibold text-[var(--text)]">How it plans</h2>
            <ul className="m-0 mt-2 list-none space-y-1.5 p-0">
              {(['event', 'sales', 'follow_up', 'client', 'admin'] as const).map((k) => (
                <li key={k} className="flex items-start gap-2">
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-sm ${BLOCK_STYLE[k].bar}`} aria-hidden="true" />
                  <span>
                    <b className="text-[var(--text)]">{BLOCK_STYLE[k].label}.</b>{' '}
                    {k === 'event' && 'Fixed from your calendar, with prep before client calls and a gap after.'}
                    {k === 'sales' && 'Protected time for Engineer OS and MVP Cricket. Only a meeting moves it.'}
                    {k === 'client' && 'The rest of the day, per project or engagement. Retainers on pace, the most pressing work first. Open the board and pick the tasks.'}
                    {k === 'follow_up' && 'Afternoon reminders keep their time. Morning ones go in the sales block.'}
                    {k === 'admin' && 'Inbox, invoices and quick jobs, late in the day.'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="m-0 mt-3 text-[var(--text-3)]">Drag a block to move it, or its bottom edge to resize. Moving pins it, so replanning works around it.</p>
            {stats.waitingOnOthers ? <p className="m-0 mt-2 text-[var(--text-3)]">{stats.waitingOnOthers} task{stats.waitingOnOthers === 1 ? ' is' : 's are'} waiting on someone else, so they don&apos;t count towards block time.</p> : null}
          </section>
        </aside>
      </div>

      {menuBlock && menuPos ? (() => {
        const b = menuBlock
        const done = b.status === 'done'
        const movable = b.kind !== 'event'
        return (
                          <div className="fixed z-50 grid min-w-[170px] gap-0.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-1 text-left text-xs shadow-[var(--shadow-lg)]" role="menu" data-block-menu style={menuPos.style}>
                            {b.kind !== 'lunch' && b.kind !== 'event' && b.kind !== 'prep' ? (
                              <button type="button" role="menuitem" className="rounded px-2 py-1.5 text-left hover:bg-[var(--surface-2)]" onClick={() => { setMenuFor(null); toggleDone(b) }}>
                                {done ? 'Mark not done' : 'Mark done'}
                              </button>
                            ) : null}
                            {movable ? (
                              <button type="button" role="menuitem" className="rounded px-2 py-1.5 text-left hover:bg-[var(--surface-2)]" onClick={() => { setMenuFor(null); setEditing({ id: b.id, start: fromMinutes(minutesOnDay(b.start_at, dateKey)), end: fromMinutes(minutesOnDay(b.end_at, dateKey)) }) }}>
                                Change time
                              </button>
                            ) : null}
                            <button type="button" role="menuitem" className="rounded px-2 py-1.5 text-left hover:bg-[var(--surface-2)]" onClick={() => { setMenuFor(null); toggleLock(b) }}>
                              {b.locked ? 'Unpin (replan can move it)' : 'Pin here'}
                            </button>
                            {b.task_id && (b.kind === 'task' || b.kind === 'follow_up') ? (
                              <button type="button" role="menuitem" className="rounded px-2 py-1.5 text-left hover:bg-[var(--surface-2)]" onClick={() => { setMenuFor(null); setBlocks((all) => all.filter((x) => x.id !== b.id)); push(b.task_id as string, b.title) }}>
                                Push to next work day
                              </button>
                            ) : null}
                            {b.kind !== 'event' ? (
                              <button type="button" role="menuitem" className="rounded px-2 py-1.5 text-left text-[var(--red)] hover:bg-[var(--surface-2)]" onClick={() => { setMenuFor(null); remove(b) }}>
                                Remove from today
                              </button>
                            ) : null}
                          </div>
        )
      })() : null}

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Change time">
        {editing ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              saveTimes()
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1">
                <span className="os-label">Start</span>
                <input type="time" step={300} className="os-input" value={editing.start} onChange={(e) => setEditing({ ...editing, start: e.target.value })} required />
              </label>
              <label className="grid gap-1">
                <span className="os-label">End</span>
                <input type="time" step={300} className="os-input" value={editing.end} onChange={(e) => setEditing({ ...editing, end: e.target.value })} required />
              </label>
            </div>
            <p className="m-0 text-xs text-[var(--text-3)]">The block stays pinned at this time when you replan.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm">Save</button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  )
}
