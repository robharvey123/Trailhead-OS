// Follow-up reminder times. A reminder is a task with remind_at set; these
// helpers turn "tomorrow" or "in 2 weeks" into a real instant at 9am London
// time, and back into a short label. Pure, so they run on server and client.

import { addDays, daysBetween, londonTodayKey, nextWeekday } from './dates'

export const REMINDER_HOUR = 9
export const FOLLOW_UP_LABEL = 'follow-up'

const LONDON = 'Europe/London'

function londonParts(date: Date): { y: number; m: number; d: number; h: number; mi: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: LONDON,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute') }
}

/** The instant that is `hour:minute` on `key` (YYYY-MM-DD) in London. */
export function londonDateTime(key: string, hour: number, minute = 0): Date {
  const [y, m, d] = key.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, hour, minute)
  const p = londonParts(new Date(guess))
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - guess
  return new Date(guess - offset)
}

/** YYYY-MM-DD of an instant in London. */
export function londonKeyOf(date: Date | string): string {
  return londonTodayKey(typeof date === 'string' ? new Date(date) : date)
}

/** "HH:MM" of an instant in London, for a datetime-local default. */
export function londonTimeOf(date: Date | string): string {
  const p = londonParts(typeof date === 'string' ? new Date(date) : date)
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}

export interface ReminderPreset {
  id: string
  label: string
  at: Date
}

/**
 * The one-tap choices. "Later today" only while there is a working day left
 * (before 5pm); everything else lands at 9am.
 */
export function reminderPresets(now: Date = new Date()): ReminderPreset[] {
  const today = londonTodayKey(now)
  const at9 = (key: string) => londonDateTime(key, REMINDER_HOUR)
  const out: ReminderPreset[] = []
  const { h } = londonParts(now)
  if (h < 17) {
    const later = new Date(now.getTime() + 3 * 3_600_000)
    later.setUTCMinutes(Math.ceil(later.getUTCMinutes() / 15) * 15, 0, 0)
    out.push({ id: 'later', label: 'Later today', at: later })
  }
  out.push(
    { id: 'tomorrow', label: 'Tomorrow', at: at9(addDays(today, 1)) },
    { id: '3d', label: 'In 3 days', at: at9(addDays(today, 3)) },
    { id: 'next-week', label: 'Next week', at: at9(nextWeekday(today, 1)) },
    { id: '2w', label: 'In 2 weeks', at: at9(addDays(today, 14)) },
    { id: '1m', label: 'In a month', at: at9(addDays(today, 30)) },
  )
  return out
}

/** Snooze choices: a shorter list for a reminder that has already fired. */
export function snoozePresets(now: Date = new Date()): ReminderPreset[] {
  return reminderPresets(now).filter((p) => p.id !== '1m' && p.id !== '3d')
}

/** Short label: "Today 14:00", "Tomorrow 9:00", "Mon 9:00", "15 Jan", "2d overdue". */
export function reminderLabel(iso: string, now: Date = new Date()): string {
  const at = new Date(iso)
  const key = londonKeyOf(at)
  const diff = daysBetween(londonTodayKey(now), key)
  const time = londonTimeOf(at).replace(/^0/, '')
  if (at.getTime() <= now.getTime()) {
    if (diff === 0) return `Due ${time}`
    return `${-diff}d overdue`
  }
  if (diff === 0) return `Today ${time}`
  if (diff === 1) return `Tomorrow ${time}`
  if (diff < 7) return `${at.toLocaleDateString('en-GB', { weekday: 'short', timeZone: LONDON })} ${time}`
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: LONDON })
}

/** Value for an <input type="datetime-local"> showing `iso` in London time. */
export function toLocalInput(iso: Date | string): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  return `${londonKeyOf(d)}T${londonTimeOf(d)}`
}

/** Parse a datetime-local value as London time. */
export function fromLocalInput(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!m) return null
  return londonDateTime(m[1], Number(m[2]), Number(m[3]))
}
