// Day planner settings: working hours, lunch, the protected sales block and
// work block sizes. Stored per user in planner_settings.settings (jsonb)
// and always read through resolvePlannerSettings, so a missing or partial row
// falls back to these defaults and new keys need no SQL.

import type { EngagementTaskPriority } from '@/lib/types'

export interface PlannerSettings {
  /** "HH:MM" London time. */
  dayStart: string
  dayEnd: string
  lunchStart: string
  /** 0 turns lunch off. */
  lunchMinutes: number
  /** Protected sales block. */
  salesStart: string
  /** 0 turns the sales block off. */
  salesMinutes: number
  /** 0 = Sunday ... 6 = Saturday. */
  salesDays: number[]
  /** Gap left after every meeting. */
  bufferMinutes: number
  /** Prep slot before meetings with a client, contact or call link. 0 = off. */
  prepMinutes: number
  /** Admin and inbox block at the end of the day. 0 = off. */
  adminMinutes: number
  /** Time a task counts for, when sizing a work block, if it has no estimate. */
  defaultMinutes: Record<EngagementTaskPriority, number>
  /** Longest single work block. */
  clientBlockMax: number
  /** Work days, used to spread retainer hours over the days left. */
  workDays: number[]
  /** Build the plan by itself each work day morning and send a summary. */
  autoPlan: boolean
  /** "HH:MM" London time for the morning plan. */
  morningAt: string
  /** Replan the rest of today when a meeting is added, moved or cancelled. */
  autoReplan: boolean
  /** At the end of the day: what got done, what carries over, time to log. */
  wrapUp: boolean
  /** Copy planned blocks into Google Calendar as free, private events. */
  googleWriteBack: boolean
}

export const DEFAULT_PLANNER_SETTINGS: PlannerSettings = {
  dayStart: '08:30',
  dayEnd: '17:30',
  lunchStart: '12:30',
  lunchMinutes: 45,
  salesStart: '09:30',
  salesMinutes: 120,
  salesDays: [1, 2, 3, 4, 5],
  bufferMinutes: 10,
  prepMinutes: 15,
  adminMinutes: 30,
  defaultMinutes: { urgent: 60, high: 60, normal: 30, low: 15 },
  clientBlockMax: 180,
  workDays: [1, 2, 3, 4, 5],
  autoPlan: true,
  morningAt: '06:45',
  autoReplan: true,
  wrapUp: true,
  googleWriteBack: true,
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value)
}

/** "HH:MM" to minutes after midnight. */
export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

/** Minutes after midnight to "HH:MM". */
export function fromMinutes(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function int(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'on' || value === 'true') return true
  if (value === 'off' || value === 'false') return false
  return fallback
}

function days(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return fallback
  const out = [...new Set(value.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  return out
}

/** Stored jsonb (anything) over the defaults, with every value range-checked. */
export function resolvePlannerSettings(raw: unknown): PlannerSettings {
  const d = DEFAULT_PLANNER_SETTINGS
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const dm = (r.defaultMinutes && typeof r.defaultMinutes === 'object' ? r.defaultMinutes : {}) as Record<string, unknown>

  let dayStart = isTime(r.dayStart) ? r.dayStart : d.dayStart
  let dayEnd = isTime(r.dayEnd) ? r.dayEnd : d.dayEnd
  if (toMinutes(dayEnd) - toMinutes(dayStart) < 60) {
    dayStart = d.dayStart
    dayEnd = d.dayEnd
  }

  return {
    dayStart,
    dayEnd,
    lunchStart: isTime(r.lunchStart) ? r.lunchStart : d.lunchStart,
    lunchMinutes: int(r.lunchMinutes, d.lunchMinutes, 0, 120),
    salesStart: isTime(r.salesStart) ? r.salesStart : d.salesStart,
    salesMinutes: int(r.salesMinutes, d.salesMinutes, 0, 480),
    salesDays: days(r.salesDays, d.salesDays),
    bufferMinutes: int(r.bufferMinutes, d.bufferMinutes, 0, 60),
    prepMinutes: int(r.prepMinutes, d.prepMinutes, 0, 60),
    adminMinutes: int(r.adminMinutes, d.adminMinutes, 0, 120),
    defaultMinutes: {
      urgent: int(dm.urgent, d.defaultMinutes.urgent, 5, 480),
      high: int(dm.high, d.defaultMinutes.high, 5, 480),
      normal: int(dm.normal, d.defaultMinutes.normal, 5, 480),
      low: int(dm.low, d.defaultMinutes.low, 5, 480),
    },
    clientBlockMax: int(r.clientBlockMax, d.clientBlockMax, 30, 480),
    workDays: days(r.workDays, d.workDays),
    autoPlan: bool(r.autoPlan, d.autoPlan),
    morningAt: isTime(r.morningAt) ? r.morningAt : d.morningAt,
    autoReplan: bool(r.autoReplan, d.autoReplan),
    wrapUp: bool(r.wrapUp, d.wrapUp),
    googleWriteBack: bool(r.googleWriteBack, d.googleWriteBack),
  }
}

/** Short label for a length in minutes: 45m, 1h, 1h30. */
export function durationLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${h}h${String(rest).padStart(2, '0')}` : `${h}h`
}

/** Choices offered for a task's length. */
export const ESTIMATE_CHOICES = [10, 15, 30, 45, 60, 90, 120, 180, 240]
