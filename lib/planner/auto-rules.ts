// What the day planner does by itself, and what it says when it does. Pure,
// so the 15-minute cron's decisions and messages can be tested.
//
//   morning  Build today's plan at the morning time on a work day and send it.
//   replan   A meeting was added, moved or cancelled: replan the rest of today.
//   wrap     At the end of the day: done, carrying over, client time to log.

import { minutesOnDay } from './time'
import { durationLabel, fromMinutes, toMinutes, type PlannerSettings } from './settings'
import type { BlockKind, PlanItem } from './engine'

export type TickAction = 'morning' | 'replan' | 'wrap'

/** Most automatic replans in one day, so a flapping calendar can't spam you. */
export const MAX_AUTO_REPLANS = 12
/** Don't send the wrap-up if the cron only catches up this long after the day ended. */
const WRAP_WINDOW = 180

export interface TickPlan {
  morning_sent_at?: string | null
  wrap_sent_at?: string | null
  event_signature: string | null
  auto_replans?: number
}

export interface TickState {
  nowMinute: number
  isWorkDay: boolean
  settings: PlannerSettings
  plan: TickPlan | null
  /** eventSignature() of the calendar right now. */
  signature: string
}

/**
 * The times in an eventSignature(), without the row ids. A calendar feed or
 * sync that re-creates unchanged meetings changes their ids but not their
 * times, and that is nothing to replan for.
 */
export function signatureTimes(signature: string | null): string {
  return (signature ?? '')
    .split(',')
    .map((part) => part.split('|').slice(1).join('|'))
    .filter(Boolean)
    .sort()
    .join(',')
}

export function tickActions(st: TickState): TickAction[] {
  const s = st.settings
  const dayEnd = toMinutes(s.dayEnd)
  const morning = toMinutes(s.morningAt)
  const out: TickAction[] = []

  const morningDue = s.autoPlan && st.isWorkDay && !st.plan?.morning_sent_at && st.nowMinute >= morning && st.nowMinute < dayEnd
  if (morningDue) out.push('morning')

  if (
    !morningDue &&
    s.autoReplan &&
    st.plan &&
    signatureTimes(st.plan.event_signature) !== signatureTimes(st.signature) &&
    st.nowMinute < dayEnd &&
    (st.plan.auto_replans ?? 0) < MAX_AUTO_REPLANS
  ) {
    out.push('replan')
  }

  if (s.wrapUp && st.plan && !st.plan.wrap_sent_at && st.nowMinute >= dayEnd && st.nowMinute < dayEnd + WRAP_WINDOW) out.push('wrap')
  return out
}

// ── Messages ─────────────────────────────────────────────────────────────────

export interface SummaryBlock {
  kind: BlockKind
  start_at: string
  end_at: string
  title: string
  detail: string | null
  items: PlanItem[]
  task_id: string | null
  engagement_id: string | null
  status: 'planned' | 'done'
  time_entry_id?: string | null
}

function len(b: SummaryBlock): number {
  return Math.max(0, Math.round((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000))
}

function at(iso: string, dateKey: string): string {
  return fromMinutes(minutesOnDay(iso, dateKey))
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The morning push: one line per kind of time, the first meeting, and what didn't fit. */
export function morningMessage(blocks: SummaryBlock[], overflowCount: number, dateKey: string): { title: string; body: string } {
  const sorted = [...blocks].sort((a, b) => a.start_at.localeCompare(b.start_at))
  const meetings = sorted.filter((b) => b.kind === 'event')
  const sales = sorted.filter((b) => b.kind === 'sales')
  const clientMin = sorted.filter((b) => b.kind === 'client').reduce((n, b) => n + len(b), 0)
  const work = sorted.filter((b) => b.kind === 'client')
  const followUps = sorted.filter((b) => b.kind === 'follow_up').length

  const bits: string[] = []
  if (meetings.length) bits.push(`${plural(meetings.length, 'meeting')}, first ${meetings[0].title} at ${at(meetings[0].start_at, dateKey)}`)
  if (sales.length) {
    const s0 = sales[0]
    bits.push(sales.length === 1 ? `sales ${at(s0.start_at, dateKey)} to ${at(s0.end_at, dateKey)}` : `sales ${durationLabel(sales.reduce((n, b) => n + len(b), 0))} from ${at(s0.start_at, dateKey)}`)
  }
  if (clientMin) {
    const names = [...new Set(work.map((b) => b.title))]
    bits.push(`${durationLabel(clientMin)} work on ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`)
  }
  if (followUps) bits.push(plural(followUps, 'follow-up'))
  let body = bits.length ? `${bits.join(', ')}.` : 'A clear day. Nothing booked and nothing due.'
  body = body.charAt(0).toUpperCase() + body.slice(1)
  if (overflowCount) body += ` ${plural(overflowCount, 'follow-up')} didn't fit.`
  return { title: 'Your day is planned', body }
}

export interface CalendarChange {
  added: { title: string; start: string }[]
  moved: { title: string; start: string }[]
  removed: number
}

/** What changed in the calendar since the plan, from now on. Null when nothing ahead changed. */
export function calendarChange(
  previousSignature: string | null,
  events: { id: string; title: string; start_at: string; end_at: string; all_day: boolean | null }[],
  now: Date,
  dateKey: string
): CalendarChange | null {
  const before = new Map<string, { start: number; end: number }>()
  for (const part of (previousSignature ?? '').split(',')) {
    const [id, s, e] = part.split('|')
    if (id && s && e) before.set(id, { start: Number(s), end: Number(e) })
  }
  const nowMs = now.getTime()
  const change: CalendarChange = { added: [], moved: [], removed: 0 }
  const timed = events.filter((e) => !e.all_day)
  const seen = new Set(timed.map((e) => e.id))
  // Rows that left the calendar, by their exact time. A feed or sync that
  // re-creates an unchanged meeting gives it a new id at the same time: that
  // is the same meeting, not a cancellation plus a new one.
  const gone = new Map<string, number>()
  for (const [id, old] of before) {
    if (seen.has(id)) continue
    const k = `${old.start}|${old.end}`
    gone.set(k, (gone.get(k) ?? 0) + 1)
  }
  for (const e of timed) {
    const start = new Date(e.start_at).getTime()
    const end = new Date(e.end_at).getTime()
    const old = before.get(e.id)
    if (!old) {
      const k = `${start}|${end}`
      const n = gone.get(k) ?? 0
      if (n) {
        gone.set(k, n - 1)
        continue
      }
    }
    const ahead = end > nowMs || (old != null && old.end > nowMs)
    if (!ahead) continue
    const label = { title: e.title || 'Busy', start: at(e.start_at, dateKey) }
    if (!old) change.added.push(label)
    else if (old.start !== start || old.end !== end) change.moved.push(label)
  }
  for (const [k, n] of gone) if (n && Number(k.split('|')[1]) > nowMs) change.removed += n
  if (!change.added.length && !change.moved.length && !change.removed) return null
  return change
}

export function replanMessage(change: CalendarChange): { title: string; body: string } {
  const bits: string[] = []
  for (const a of change.added.slice(0, 2)) bits.push(`New: ${a.title} at ${a.start}.`)
  for (const m of change.moved.slice(0, 2)) bits.push(`Moved: ${m.title} to ${m.start}.`)
  const more = Math.max(0, change.added.length - 2) + Math.max(0, change.moved.length - 2)
  if (more) bits.push(`${plural(more, 'other change')}.`)
  if (change.removed) bits.push(`${plural(change.removed, 'meeting')} cancelled.`)
  bits.push('The rest of today is replanned.')
  return { title: 'Calendar changed', body: bits.join(' ') }
}

export interface WrapSummary {
  done: number
  carry: string[]
  /** Client time not yet logged, minutes. */
  toLog: number
}

/**
 * End of day. `openTaskIds` are the plan's tasks still open in the task list.
 * Client time to log is any client block (or task block on an engagement) that
 * has no time entry yet.
 */
export function wrapSummary(blocks: SummaryBlock[], openTaskIds: Set<string>): WrapSummary {
  const planned = new Set(planTaskIds(blocks))
  const carry = [...planned].filter((id) => openTaskIds.has(id))
  const done = planned.size - carry.length
  const toLog = blocks.filter((b) => isLoggable(b) && !b.time_entry_id).reduce((n, b) => n + len(b), 0)
  return { done, carry, toLog }
}

/** Every task on a plan: blocks of their own and tasks listed inside bigger blocks. */
export function planTaskIds(blocks: Pick<SummaryBlock, 'task_id' | 'items'>[]): string[] {
  const ids = new Set<string>()
  for (const b of blocks) {
    if (b.task_id) ids.add(b.task_id)
    for (const i of Array.isArray(b.items) ? b.items : []) if (i.id && i.type !== 'link') ids.add(i.id)
  }
  return [...ids]
}

/** A block whose time belongs on an engagement's timesheet. */
export function isLoggable(b: Pick<SummaryBlock, 'kind' | 'engagement_id'>): boolean {
  return Boolean(b.engagement_id) && (b.kind === 'client' || b.kind === 'task')
}

export function wrapMessage(w: WrapSummary): { title: string; body: string } | null {
  if (!w.done && !w.carry.length && !w.toLog) return null
  const bits = [`${w.done} done`]
  if (w.carry.length) bits.push(`${w.carry.length} carr${w.carry.length === 1 ? 'ies' : 'y'} to tomorrow`)
  let body = `${bits.join(', ')}.`
  if (w.toLog) body += ` ${durationLabel(w.toLog)} of client time to log.`
  return { title: 'Day wrap-up', body }
}
