// The day planner engine. Pure: it takes a day's calendar, tasks, retainer
// pace and sales queue (already loaded and converted to minutes after London
// midnight) and returns time blocks. No AI, no database, so the same inputs
// always give the same plan and it can be tested.
//
// Order of placement, each step only using time the earlier steps left free:
//   1. Calendar events, fixed, with a buffer after each
//   2. Lunch, nudged if a meeting sits on it
//   3. The protected sales block (Engineer OS, MVP Cricket): follow-ups due,
//      the call queue and leads. Only a meeting can move it.
//   4. Prep before meetings with a client, contact or call link, where free
//   5. Timed follow-ups later in the day, at their time
//   6. Work blocks: time for each live project or engagement, sized by
//      retainer pace and the work due on it. Tasks are not scheduled one by
//      one: the block links to that project's task board.
//   7. One admin and inbox block, as late as it fits
// Follow-ups that find no slot go to the overflow list.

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
  projectId?: string | null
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

/** Shortest work block worth having. */
const WORK_MIN = 60

interface WorkUnit {
  key: string
  name: string
  href: string
  engagementId: string | null
  retainer: boolean
  overdue: boolean
  /** Minutes this workstream wants today. 0 = live but nothing pressing. */
  need: number
  score: number
  detail: string
}

/**
 * The day's workstreams: retainers (sized to pace) and every live project or
 * engagement with open work, with how much time each needs today. A task on a
 * retainer engagement counts towards that engagement, whatever project it sits in.
 */
function workUnits(input: EngineInput, candidates: PlanTask[], mine: PlanTask[], handled: Set<string>, warnings: string[]): WorkUnit[] {
  const { settings: s, dateKey, myFirstName } = input
  const retainers = new Map(input.engagements.map((e) => [e.id, e]))
  type Group = { key: string; name: string; href: string; engagementId: string | null; open: PlanTask[]; inPlay: PlanTask[] }
  const groups = new Map<string, Group>()
  const groupFor = (t: PlanTask): Group | null => {
    let g: Omit<Group, 'open' | 'inPlay'> | null = null
    if (t.engagementId && retainers.has(t.engagementId)) {
      const e = retainers.get(t.engagementId)!
      g = { key: `e:${e.id}`, name: e.name, href: `/engagements/${e.id}/tasks`, engagementId: e.id }
    } else if (t.projectId) {
      g = { key: `p:${t.projectId}`, name: t.projectName ?? 'Project', href: `/projects/records/${t.projectId}?tab=tasks`, engagementId: t.engagementId }
    } else if (t.engagementId) {
      g = { key: `e:${t.engagementId}`, name: t.engagementName ?? 'Engagement', href: `/engagements/${t.engagementId}/tasks`, engagementId: t.engagementId }
    }
    if (!g) return null
    const existing = groups.get(g.key)
    if (existing) return existing
    const made = { ...g, open: [], inPlay: [] }
    groups.set(g.key, made)
    return made
  }
  for (const e of input.engagements) groupFor({ engagementId: e.id } as PlanTask)
  const inPlayIds = new Set(candidates.map((t) => t.id))
  for (const t of mine) {
    if (t.isFollowUp || handled.has(t.id)) continue
    const g = groupFor(t)
    if (!g) continue
    g.open.push(t)
    if (inPlayIds.has(t.id)) g.inPlay.push(t)
  }

  // Time already held for a workstream by a kept block counts towards today.
  const keptByHref = new Map<string, number>()
  for (const k of input.kept) {
    if (k.kind !== 'client') continue
    const href = k.items.find((i) => i.type === 'link')?.href ?? (k.engagementId ? `/engagements/${k.engagementId}/tasks` : '')
    keptByHref.set(href, (keptByHref.get(href) ?? 0) + (k.end - k.start))
  }

  const out: WorkUnit[] = []
  for (const g of groups.values()) {
    const retainer = g.engagementId && g.key === `e:${g.engagementId}` ? retainers.get(g.engagementId) ?? null : null
    if (!retainer && !g.open.length) continue
    const work = g.inPlay.reduce((n, t) => n + taskMinutes(t, s), 0)
    const pace = retainer ? retainerMinutesToday(retainer, dateKey, s.workDays) : 0
    const need = Math.max(0, Math.max(work, pace) - (keptByHref.get(g.href) ?? 0))
    const overdueN = g.open.filter((t) => t.dueDate && t.dueDate < dateKey).length
    const todayN = g.open.filter((t) => t.dueDate === dateKey).length
    const weekN = g.open.filter((t) => t.dueDate && t.dueDate > dateKey && t.dueDate <= addDays(dateKey, 7)).length
    let score = Math.max(0, ...g.inPlay.map((t) => taskScore(t, dateKey, myFirstName))) + Math.min(20, g.inPlay.length * 3)
    const bits: string[] = []
    if (retainer) {
      const left = Math.max(0, Math.round((retainer.includedHours - retainer.usedHours) * 10) / 10)
      bits.push(`${left}h left of ${retainer.includedHours}h this month`)
      const days = workDaysLeft(dateKey, retainer.periodEnd, s.workDays)
      if (pace > s.clientBlockMax) {
        warnings.push(`${retainer.name} is behind pace: ${left}h left with ${days} work day${days === 1 ? '' : 's'} in the month.`)
        score += 20
      }
      if (pace > 0) score = Math.max(55, score)
    }
    if (overdueN) bits.push(`${overdueN} overdue`)
    if (todayN) bits.push(`${todayN} due today`)
    if (weekN) bits.push(`${weekN} due this week`)
    if (!overdueN && !todayN && !weekN) bits.push(`${g.open.length} open task${g.open.length === 1 ? '' : 's'}`)
    out.push({ key: g.key, name: g.name, href: g.href, engagementId: g.engagementId, retainer: Boolean(retainer && pace > 0), overdue: overdueN > 0, need, score, detail: bits.join(', ') })
  }
  return out.sort((a, b) => b.score - a.score || b.need - a.need || a.name.localeCompare(b.name))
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

  // 6. Work blocks: time for each live project or engagement, not a task list.
  // Tasks only decide how much time a workstream needs today and which goes
  // first; the work itself is picked from that project's board in the block.
  const workingDay = s.workDays.includes(weekday(dateKey))
  const units = workingDay ? workUnits(input, work, mine, handled, warnings) : []
  let clientMinutes = 0
  const placed = new Map<string, number>()
  const placeUnit = (u: WorkUnit, minutes: number): boolean => {
    let slot = free().find((f) => f.end - f.start >= minutes)
    let length = minutes
    // A work block can shrink to fit, never below 30 minutes.
    if (!slot) {
      const best = free().sort((a, b) => b.end - b.start - (a.end - a.start))[0]
      if (!best || best.end - best.start < 30) return false
      slot = best
      length = best.end - best.start
    }
    const start = slot.start
    blocks.push(block({
      kind: 'client',
      start,
      end: start + length,
      title: u.name,
      detail: u.detail,
      items: [{ type: 'link', title: 'Open task board', href: u.href }],
      engagementId: u.engagementId,
    }))
    reserve(start, start + length)
    clientMinutes += length
    placed.set(u.key, (placed.get(u.key) ?? 0) + length)
    return true
  }
  // First pass: each workstream with work in play gets its block, most pressing first.
  for (const u of units.filter((x) => x.need > 0)) {
    const target = Math.min(s.clientBlockMax, Math.max(WORK_MIN, Math.ceil(u.need / 30) * 30))
    if (!placeUnit(u, target) && (u.retainer || u.overdue)) warnings.push(`No room for ${u.name} today.`)
  }
  // Second pass: free stretches of an hour or more go to the next workstream
  // still short of what it needs, then to live ones with nothing pressing.
  for (let guard = 0; guard < 12; guard++) {
    const gap = free().filter((f) => f.end - f.start >= WORK_MIN).sort((a, b) => a.start - b.start)[0]
    if (!gap) break
    const next = units.find((u) => (placed.get(u.key) ?? 0) < u.need) ?? units.find((u) => !placed.has(u.key))
    if (!next) break
    const want = Math.max(WORK_MIN, Math.ceil(Math.max(0, next.need - (placed.get(next.key) ?? 0)) / 30) * 30)
    if (!placeUnit(next, Math.min(s.clientBlockMax, want, gap.end - gap.start))) break
  }

  // 7. Admin and inbox: one block, as late in the day as it fits.
  let adminMinutes = 0
  const loose = workingDay ? mine.filter((t) => !t.isFollowUp && !t.engagementId && !t.projectId && !handled.has(t.id)) : []
  if (workingDay && s.adminMinutes > 0 && !keptKinds.has('admin')) {
    const f = free()
    let slot: Interval | null = null
    for (let i = f.length - 1; i >= 0 && !slot; i--) {
      if (f[i].end - f[i].start >= 15) slot = f[i]
    }
    if (slot) {
      const length = Math.min(s.adminMinutes, slot.end - slot.start)
      const start = slot.end - length
      const items: PlanItem[] = [{ type: 'link', title: 'Inbox', href: '/inbox' }]
      if (loose.length) items.push({ type: 'link', title: `${loose.length} task${loose.length === 1 ? '' : 's'} not on a project`, href: '/tasks' })
      blocks.push(block({ kind: 'admin', start, end: start + length, title: 'Admin and inbox', detail: 'Email, invoices, quick jobs', items }))
      reserve(start, start + length)
      adminMinutes = length
    }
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
      tasks: 0,
      admin: adminMinutes,
      free: freeMinutes,
      waitingOnOthers,
    },
    allDay,
  }
}
