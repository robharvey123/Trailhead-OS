// The day planner engine. Pure: it takes a day's calendar, tasks, retainer
// pace and sales queue (already loaded and converted to minutes after London
// midnight) and returns time blocks. No AI, no database, so the same inputs
// always give the same plan and it can be tested.
//
// Order of placement, each step only using time the earlier steps left free:
//   1. Calendar events, fixed, with a buffer after each
//   2. Lunch, nudged if a meeting sits on it
//   3. The protected sales block (Engineer OS, MVP Cricket): follow-ups due,
//      the call queue and leads. Only a meeting can move it, never a task.
//   4. Prep before meetings with a client, contact or call link, where free
//   5. Timed follow-ups later in the day, at their time
//   6. Client blocks sized to retainer pace, and tasks, by score, earliest first
//   7. Small tasks batched into one admin block, as late as it fits
// Anything left over goes to the overflow list.

import { addDays, daysBetween, weekday } from '@/lib/tasks/dates'
import type { EngagementTaskPriority, EngagementTaskStatus } from '@/lib/types'
import { durationLabel, toMinutes, type PlannerSettings } from './settings'

export type BlockKind = 'event' | 'prep' | 'sales' | 'client' | 'task' | 'admin' | 'follow_up' | 'lunch'

export interface PlanItem {
  type: 'task' | 'reminder' | 'link'
  /** Task id for task/reminder items. */
  id?: string
  title: string
  minutes?: number
  href: string
  detail?: string
}

export interface PlannedBlock {
  kind: BlockKind
  /** Minutes after London midnight. */
  start: number
  end: number
  title: string
  detail: string | null
  items: PlanItem[]
  taskId: string | null
  eventId: string | null
  engagementId: string | null
  locked: boolean
  status: 'planned' | 'done'
}

export interface PlanEvent {
  id: string
  title: string
  start: number
  end: number
  allDay: boolean
  /** Has a contact, engagement or call link, so it gets a prep slot. */
  external: boolean
}

export interface PlanTask {
  id: string
  title: string
  priority: EngagementTaskPriority
  status: EngagementTaskStatus
  dueDate: string | null
  estimate: number | null
  engagementId: string | null
  engagementName: string | null
  projectName: string | null
  labels: string[]
  /** Reminder time as minutes on the plan day; negative when it fell due on an earlier day. */
  remindAt: number | null
  /** Follow-up reminder (has remind_at, or the follow-up label). */
  isFollowUp: boolean
  /** Who the follow-up is with, for the sales block list. */
  who: string | null
  href: string
  /** On an earlier day's plan and not finished, so it goes ahead of new work. */
  carried?: boolean
}

export interface PlanEngagement {
  id: string
  name: string
  includedHours: number
  usedHours: number
  /** Last day of the current billing month, YYYY-MM-DD. */
  periodEnd: string
}

export interface SalesInputs {
  callQueue: number
  callbacksDue: number
  leadsPending: number
}

export interface OverflowItem {
  taskId: string
  title: string
  minutes: number
  priority: EngagementTaskPriority
  dueDate: string | null
  href: string
  reason: string
}

export interface PlanStats {
  meetings: number
  sales: number
  client: number
  tasks: number
  admin: number
  free: number
  waitingOnOthers: number
}

export interface EngineInput {
  dateKey: string
  /** Plan from this minute (now, when replanning today). Null plans the whole day. */
  fromMinute: number | null
  settings: PlannerSettings
  events: PlanEvent[]
  tasks: PlanTask[]
  engagements: PlanEngagement[]
  sales: SalesInputs
  /** Blocks that stay where they are: locked, done, started or past. */
  kept: PlannedBlock[]
  /** First name, lower case, so waiting-<me> reads as "your move". */
  myFirstName: string | null
}

export interface EngineOutput {
  blocks: PlannedBlock[]
  overflow: OverflowItem[]
  warnings: string[]
  stats: PlanStats
  allDay: { id: string; title: string }[]
}

type Interval = { start: number; end: number }

const SNAP = 5

function snapUp(m: number): number {
  return Math.ceil(m / SNAP) * SNAP
}

function snapDown(m: number): number {
  return Math.floor(m / SNAP) * SNAP
}

/** Merge overlapping or touching intervals. */
function merge(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  const out: Interval[] = []
  for (const i of sorted) {
    const last = out[out.length - 1]
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end)
    else out.push({ ...i })
  }
  return out
}

/** The window minus the busy intervals. */
function freeIntervals(window: Interval, busy: Interval[]): Interval[] {
  const out: Interval[] = []
  let cursor = window.start
  for (const b of merge(busy)) {
    if (b.end <= cursor) continue
    if (b.start >= window.end) break
    if (b.start > cursor) out.push({ start: cursor, end: Math.min(b.start, window.end) })
    cursor = Math.max(cursor, b.end)
  }
  if (cursor < window.end) out.push({ start: cursor, end: window.end })
  return out
    .map((i) => ({ start: snapUp(i.start), end: snapDown(i.end) }))
    .filter((i) => i.end > i.start)
}

function isFree(free: Interval[], start: number, end: number): boolean {
  return free.some((f) => f.start <= start && f.end >= end)
}

const PRIORITY_POINTS: Record<EngagementTaskPriority, number> = { urgent: 60, high: 35, normal: 10, low: 0 }

/** How urgent a task is today. Higher goes earlier in the day. */
export function taskScore(task: PlanTask, dateKey: string, myFirstName: string | null): number {
  let s = PRIORITY_POINTS[task.priority] ?? 10
  if (task.dueDate) {
    const days = daysBetween(dateKey, task.dueDate)
    if (days < 0) s += 100 + Math.min(30, -days * 3)
    else if (days === 0) s += 80
    else if (days === 1) s += 45
    else if (days <= 7) s += 30 - days * 3
  }
  if (task.status === 'in_progress') s += 15
  if (task.carried) s += 25
  if (myFirstName && task.labels.includes(`waiting-${myFirstName}`)) s += 10
  return s
}

/** Waiting on someone other than me: not mine to do today. */
export function isWaitingOnOthers(task: PlanTask, myFirstName: string | null): boolean {
  return task.labels.some((l) => l.startsWith('waiting-') && l !== `waiting-${myFirstName ?? ''}`)
}

function isDueByToday(task: PlanTask, dateKey: string): boolean {
  return Boolean(task.dueDate && task.dueDate <= dateKey)
}

/** Worth a slot today: due within a week, urgent/high, or already under way. */
function isCandidate(task: PlanTask, dateKey: string): boolean {
  if (task.dueDate && task.dueDate <= addDays(dateKey, 7)) return true
  if (task.priority === 'urgent' || task.priority === 'high') return true
  return task.status === 'in_progress'
}

export function taskMinutes(task: PlanTask, settings: PlannerSettings): number {
  const raw = task.estimate ?? settings.defaultMinutes[task.priority] ?? 30
  return Math.max(SNAP, snapUp(raw))
}

/** Work days from `dateKey` to `endKey`, both included. At least 1. */
export function workDaysLeft(dateKey: string, endKey: string, workDays: number[]): number {
  const total = daysBetween(dateKey, endKey)
  if (total < 0) return 1
  let n = 0
  for (let i = 0; i <= total; i++) {
    if (workDays.includes(weekday(addDays(dateKey, i)))) n++
  }
  return Math.max(1, n)
}

/** Minutes a retainer needs today to finish the month on its included hours. */
export function retainerMinutesToday(e: PlanEngagement, dateKey: string, workDays: number[]): number {
  const remaining = (e.includedHours - e.usedHours) * 60
  if (remaining <= 0) return 0
  return remaining / workDaysLeft(dateKey, e.periodEnd, workDays)
}

function block(partial: Partial<PlannedBlock> & Pick<PlannedBlock, 'kind' | 'start' | 'end' | 'title'>): PlannedBlock {
  return {
    detail: null,
    items: [],
    taskId: null,
    eventId: null,
    engagementId: null,
    locked: false,
    status: 'planned',
    ...partial,
  }
}

function taskIdsIn(b: PlannedBlock): string[] {
  const ids = b.items.filter((i) => i.type !== 'link' && i.id).map((i) => i.id as string)
  if (b.taskId) ids.push(b.taskId)
  return ids
}

export function planDay(input: EngineInput): EngineOutput {
  const { settings: s, dateKey, myFirstName } = input
  const dayStart = toMinutes(s.dayStart)
  const dayEnd = toMinutes(s.dayEnd)
  const from = input.fromMinute == null ? dayStart : Math.max(dayStart, snapUp(input.fromMinute))
  const window: Interval = { start: from, end: dayEnd }

  const blocks: PlannedBlock[] = []
  const warnings: string[] = []
  const busy: Interval[] = []

  const reserve = (start: number, end: number) => busy.push({ start, end })
  const free = () => freeIntervals(window, busy)

  // Kept blocks hold their time, and the tasks in them are already handled.
  const handled = new Set<string>()
  const keptEventIds = new Set<string>()
  for (const k of input.kept) {
    reserve(k.start, k.end)
    if (k.kind === 'event') {
      if (k.eventId) keptEventIds.add(k.eventId)
      reserve(k.end, k.end + s.bufferMinutes)
    }
    for (const id of taskIdsIn(k)) handled.add(id)
  }
  const keptKinds = new Set(input.kept.map((k) => k.kind))

  // 1. Calendar events.
  const allDay = input.events.filter((e) => e.allDay).map((e) => ({ id: e.id, title: e.title }))
  const timed = input.events
    .filter((e) => !e.allDay && e.end > e.start && !keptEventIds.has(e.id))
    .sort((a, b) => a.start - b.start)
  let meetingMinutes = input.kept.filter((k) => k.kind === 'event').reduce((t, k) => t + (k.end - k.start), 0)
  for (const e of timed) {
    // Events wholly before the planning window have happened already.
    if (e.end <= from) continue
    blocks.push(block({ kind: 'event', start: e.start, end: e.end, title: e.title, eventId: e.id }))
    reserve(e.start, e.end + s.bufferMinutes)
    meetingMinutes += Math.max(0, Math.min(e.end, dayEnd) - Math.max(e.start, dayStart))
  }

  // 2. Lunch: at its time, or the nearest free gap within an hour or so.
  if (s.lunchMinutes > 0 && !keptKinds.has('lunch')) {
    const want = toMinutes(s.lunchStart)
    const f = free()
    const options: number[] = []
    for (let shift = 0; shift <= 90; shift += SNAP) {
      options.push(want + shift)
      if (shift && shift <= 60) options.push(want - shift)
    }
    const start = options.find((t) => t >= from && isFree(f, t, t + s.lunchMinutes))
    if (start != null) {
      blocks.push(block({ kind: 'lunch', start, end: start + s.lunchMinutes, title: 'Lunch' }))
      reserve(start, start + s.lunchMinutes)
    }
  }

  // Tasks in play today.
  const open = input.tasks.filter((t) => !handled.has(t.id))
  const waitingOnOthers = open.filter((t) => isWaitingOnOthers(t, myFirstName)).length
  const mine = open.filter((t) => !isWaitingOnOthers(t, myFirstName))
  const followUps = mine.filter((t) => t.isFollowUp && (t.remindAt != null ? t.remindAt < 24 * 60 : isDueByToday(t, dateKey)))
  const followUpIds = new Set(followUps.map((t) => t.id))
  // A follow-up only comes up on its day; until then it stays out of the plan.
  const work = mine.filter((t) => !followUpIds.has(t.id) && !t.isFollowUp && isCandidate(t, dateKey))

  // 3. The protected sales block.
  const salesToday = s.salesMinutes > 0 && s.salesDays.includes(weekday(dateKey)) && !keptKinds.has('sales')
  const salesBlocks: PlannedBlock[] = []
  if (salesToday) {
    const want = toMinutes(s.salesStart)
    const pieces: Interval[] = []
    let needed = s.salesMinutes
    const tryFill = (candidates: Interval[]) => {
      for (const f of candidates) {
        if (needed <= 0 || pieces.length >= 2) break
        const len = Math.min(needed, f.end - f.start)
        if (len < 30) continue
        pieces.push({ start: f.start, end: f.start + len })
        needed -= len
      }
    }
    tryFill(free().filter((f) => f.end > want).map((f) => ({ start: Math.max(f.start, want), end: f.end })))
    // Nothing after the usual time: take the earliest free stretch before it.
    if (!pieces.length) tryFill(free().filter((f) => f.start < want))
    const placed = pieces.reduce((t, p) => t + (p.end - p.start), 0)
    if (!placed) {
      warnings.push('No room for the sales block today. Meetings fill the day.')
    } else if (placed < s.salesMinutes) {
      warnings.push(`Sales block cut to ${durationLabel(placed)} by meetings (normally ${durationLabel(s.salesMinutes)}).`)
    }
    for (const p of pieces) {
      const b = block({ kind: 'sales', start: p.start, end: p.end, title: 'Sales: Engineer OS and MVP Cricket' })
      salesBlocks.push(b)
      blocks.push(b)
      reserve(p.start, p.end)
    }
  }

  // 4. Prep before client meetings, only where the slot is still free. It comes
  // after the sales block so prep never eats protected sales time.
  if (s.prepMinutes > 0) {
    for (const e of timed) {
      if (!e.external || e.start - s.prepMinutes < from) continue
      const start = e.start - s.prepMinutes
      if (!isFree(free(), start, e.start)) continue
      blocks.push(block({ kind: 'prep', start, end: e.start, title: `Prep: ${e.title}`, eventId: e.id }))
      reserve(start, e.start)
    }
  }

  // Follow-ups: timed ones after the sales block keep their time; the rest
  // are calls to make inside the sales block.
  const salesEnd = salesBlocks.length ? Math.max(...salesBlocks.map((b) => b.end)) : null
  const intoSales: PlanTask[] = []
  const timedFollowUps: PlanTask[] = []
  for (const t of followUps.sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0))) {
    const at = t.remindAt
    if (at != null && at >= 0 && salesEnd != null && at >= salesEnd && at >= from) timedFollowUps.push(t)
    else if (salesBlocks.length) intoSales.push(t)
    else timedFollowUps.push(t)
  }
  const followUpItem = (t: PlanTask): PlanItem => ({
    type: 'reminder',
    id: t.id,
    title: t.title,
    href: t.href,
    detail: t.who ?? undefined,
  })
  if (salesBlocks.length) {
    // The longest piece carries the list; any other piece is the rest of the block.
    const first = [...salesBlocks].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)[0]
    const items: PlanItem[] = intoSales.map(followUpItem)
    const { callQueue, callbacksDue, leadsPending } = input.sales
    if (callbacksDue) items.push({ type: 'link', title: `${callbacksDue} callback${callbacksDue === 1 ? '' : 's'} due`, href: '/outreach/calls' })
    if (callQueue) items.push({ type: 'link', title: `Call queue: ${callQueue} to call`, href: '/outreach/calls' })
    if (leadsPending) items.push({ type: 'link', title: `${leadsPending} lead${leadsPending === 1 ? '' : 's'} to review`, href: '/crm/leads' })
    if (!items.length) items.push({ type: 'link', title: 'Prospecting and outreach', href: '/outreach' })
    first.items = items
    const bits = [
      intoSales.length ? `${intoSales.length} follow-up${intoSales.length === 1 ? '' : 's'}` : null,
      callbacksDue ? `${callbacksDue} callback${callbacksDue === 1 ? '' : 's'}` : null,
      callQueue ? `${callQueue} in the call queue` : null,
      leadsPending ? `${leadsPending} lead${leadsPending === 1 ? '' : 's'}` : null,
    ].filter(Boolean)
    first.detail = bits.length ? bits.join(', ') : 'Protected time for prospecting'
    for (const b of salesBlocks.filter((x) => x !== first)) {
      b.title = 'Sales: Engineer OS and MVP Cricket'
      b.detail = 'More sales time: calls and outreach'
      b.items = [{ type: 'link', title: 'Call queue', href: '/outreach/calls' }]
    }
  }

  // 5. Timed follow-ups: 15 minutes at their time, or the next free slot.
  const overflow: OverflowItem[] = []
  for (const t of timedFollowUps) {
    const at = Math.max(from, t.remindAt != null && t.remindAt >= 0 ? snapDown(t.remindAt) : from)
    const slot = free().find((f) => f.end >= Math.max(f.start, at) + 15)
    if (!slot) {
      overflow.push({ taskId: t.id, title: t.title, minutes: 15, priority: t.priority, dueDate: t.dueDate, href: t.href, reason: 'No free 15 minutes after its reminder' })
      continue
    }
    const start = Math.max(slot.start, at)
    blocks.push(block({ kind: 'follow_up', start, end: start + 15, title: t.title, detail: t.who ? `Follow up: ${t.who}` : 'Follow up', taskId: t.id }))
    reserve(start, start + 15)
  }

  // 6. Client blocks and tasks.
  const small = work.filter((t) => s.adminThreshold > 0 && taskMinutes(t, s) < s.adminThreshold)
  const smallIds = new Set(small.map((t) => t.id))
  const big = work
    .filter((t) => !smallIds.has(t.id))
    .map((t) => ({ task: t, minutes: taskMinutes(t, s), score: taskScore(t, dateKey, myFirstName) }))
    .sort((a, b) => b.score - a.score || a.task.title.localeCompare(b.task.title))

  type Unit =
    | { kind: 'task'; task: PlanTask; minutes: number; score: number }
    | { kind: 'client'; engagement: PlanEngagement; minutes: number; score: number; tasks: { task: PlanTask; minutes: number }[] }

  const units: Unit[] = []
  const inClient = new Set<string>()
  const keptClient = new Set(input.kept.filter((k) => k.kind === 'client' && k.engagementId).map((k) => k.engagementId as string))
  const workingDay = s.workDays.includes(weekday(dateKey))
  for (const e of input.engagements) {
    if (!workingDay || keptClient.has(e.id)) continue
    const pace = retainerMinutesToday(e, dateKey, s.workDays)
    if (pace <= 0) continue
    const left = workDaysLeft(dateKey, e.periodEnd, s.workDays)
    const remainingH = e.includedHours - e.usedHours
    if (pace > s.clientBlockMax) {
      warnings.push(`${e.name} is behind pace: ${Math.round(remainingH * 10) / 10}h left with ${left} work day${left === 1 ? '' : 's'} in the month.`)
    }
    const target = Math.min(s.clientBlockMax, Math.max(30, Math.ceil(pace / 15) * 15))
    const mustDo = big.filter((b) => b.task.engagementId === e.id && isDueByToday(b.task, dateKey))
    const mustMinutes = mustDo.reduce((t, b) => t + b.minutes, 0)
    const length = Math.min(s.clientBlockMax, Math.max(target, mustMinutes))
    const inside: { task: PlanTask; minutes: number }[] = []
    let used = 0
    for (const b of big.filter((x) => x.task.engagementId === e.id)) {
      if (used + b.minutes > length) continue
      inside.push({ task: b.task, minutes: b.minutes })
      inClient.add(b.task.id)
      used += b.minutes
    }
    const topScore = Math.max(0, ...big.filter((b) => inClient.has(b.task.id) && b.task.engagementId === e.id).map((b) => b.score))
    units.push({ kind: 'client', engagement: e, minutes: length, score: Math.max(55, topScore) + (pace > s.clientBlockMax ? 20 : 0), tasks: inside })
  }
  for (const b of big) {
    if (!inClient.has(b.task.id)) units.push({ kind: 'task', ...b })
  }
  units.sort((a, b) => b.score - a.score)

  let clientMinutes = 0
  let taskMinutesTotal = 0
  for (const u of units) {
    let slot = free().find((f) => f.end - f.start >= u.minutes)
    let length = u.minutes
    // A client block can shrink to fit (never below 30 minutes); a task can't.
    if (!slot && u.kind === 'client') {
      const best = free().sort((a, b) => b.end - b.start - (a.end - a.start))[0]
      if (best && best.end - best.start >= 30) {
        slot = best
        length = best.end - best.start
      }
    }
    if (!slot) {
      if (u.kind === 'task') {
        overflow.push({ taskId: u.task.id, title: u.task.title, minutes: u.minutes, priority: u.task.priority, dueDate: u.task.dueDate, href: u.task.href, reason: 'No room today' })
      } else {
        for (const t of u.tasks) {
          overflow.push({ taskId: t.task.id, title: t.task.title, minutes: t.minutes, priority: t.task.priority, dueDate: t.task.dueDate, href: t.task.href, reason: `No room for the ${u.engagement.name} block` })
        }
        warnings.push(`No room for ${u.engagement.name} today.`)
      }
      continue
    }
    const start = slot.start
    if (u.kind === 'task') {
      const t = u.task
      const where = [t.carried ? 'Carried over' : null, t.projectName ?? t.engagementName].filter(Boolean).join(' · ') || null
      blocks.push(block({ kind: 'task', start, end: start + length, title: t.title, detail: where, taskId: t.id, engagementId: t.engagementId }))
      taskMinutesTotal += length
    } else {
      // Tasks that no longer fit a shrunk block fall to overflow.
      let used = 0
      const items: PlanItem[] = []
      for (const t of u.tasks) {
        if (used + t.minutes > length) {
          overflow.push({ taskId: t.task.id, title: t.task.title, minutes: t.minutes, priority: t.task.priority, dueDate: t.task.dueDate, href: t.task.href, reason: `Didn't fit the ${u.engagement.name} block` })
          continue
        }
        items.push({ type: 'task', id: t.task.id, title: t.task.title, minutes: t.minutes, href: t.task.href })
        used += t.minutes
      }
      items.push({ type: 'link', title: `Open ${u.engagement.name}`, href: `/engagements/${u.engagement.id}` })
      const left = Math.max(0, Math.round((u.engagement.includedHours - u.engagement.usedHours) * 10) / 10)
      blocks.push(block({
        kind: 'client',
        start,
        end: start + length,
        title: u.engagement.name,
        detail: `${left}h left this month of ${u.engagement.includedHours}h`,
        items,
        engagementId: u.engagement.id,
      }))
      clientMinutes += length
    }
    reserve(start, start + length)
  }

  // 7. Admin block: small tasks, as late in the day as they fit, up to an hour.
  let adminMinutes = 0
  if (small.length) {
    const sorted = small
      .map((t) => ({ task: t, minutes: taskMinutes(t, s), score: taskScore(t, dateKey, myFirstName) }))
      .sort((a, b) => b.score - a.score)
    const wanted = Math.min(60, Math.max(15, sorted.reduce((t, x) => t + x.minutes, 0)))
    const f = free()
    let slot: Interval | null = null
    for (let i = f.length - 1; i >= 0 && !slot; i--) {
      if (f[i].end - f[i].start >= 15) slot = f[i]
    }
    if (slot) {
      const length = Math.min(wanted, slot.end - slot.start)
      const start = slot.end - length
      let used = 0
      const items: PlanItem[] = []
      for (const x of sorted) {
        if (used + x.minutes > length) {
          overflow.push({ taskId: x.task.id, title: x.task.title, minutes: x.minutes, priority: x.task.priority, dueDate: x.task.dueDate, href: x.task.href, reason: 'Admin block full' })
          continue
        }
        items.push({ type: 'task', id: x.task.id, title: x.task.title, minutes: x.minutes, href: x.task.href })
        used += x.minutes
      }
      blocks.push(block({ kind: 'admin', start, end: start + length, title: 'Admin and quick wins', detail: `${items.length} small task${items.length === 1 ? '' : 's'}`, items }))
      reserve(start, start + length)
      adminMinutes = length
    } else {
      for (const x of sorted) {
        overflow.push({ taskId: x.task.id, title: x.task.title, minutes: x.minutes, priority: x.task.priority, dueDate: x.task.dueDate, href: x.task.href, reason: 'No room today' })
      }
    }
  }

  const dueMissed = overflow.filter((o) => o.dueDate && o.dueDate <= dateKey).length
  if (dueMissed) {
    warnings.push(`${dueMissed} task${dueMissed === 1 ? '' : 's'} due by today didn't fit. Push ${dueMissed === 1 ? 'it' : 'them'} on or clear time.`)
  }

  const salesMinutes = salesBlocks.reduce((t, b) => t + (b.end - b.start), 0)
  const freeMinutes = free().reduce((t, f) => t + (f.end - f.start), 0)

  blocks.sort((a, b) => a.start - b.start || a.end - b.end)
  return {
    blocks,
    overflow,
    warnings,
    stats: {
      meetings: meetingMinutes,
      sales: salesMinutes,
      client: clientMinutes,
      tasks: taskMinutesTotal,
      admin: adminMinutes,
      free: freeMinutes,
      waitingOnOthers,
    },
    allDay,
  }
}
