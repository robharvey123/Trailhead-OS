// Date-only helpers for tasks. Everything works on YYYY-MM-DD keys in UK time,
// so a task due "today" means today in London whatever the server's clock zone.

export function londonTodayKey(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
}

function toUtc(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function fromUtc(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(key: string, days: number): string {
  const d = toUtc(key)
  d.setUTCDate(d.getUTCDate() + days)
  return fromUtc(d)
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(key: string): number {
  return toUtc(key).getUTCDay()
}

/** The next given weekday strictly after `key` (so "fri" on a Friday is a week out). */
export function nextWeekday(key: string, day: number): string {
  const diff = (day - weekday(key) + 7) % 7 || 7
  return addDays(key, diff)
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((toUtc(toKey).getTime() - toUtc(fromKey).getTime()) / 86_400_000)
}

/** Short human label for a due date relative to today: Today, Tomorrow, Fri, 12 Dec, Yesterday, 3d late. */
export function dueLabel(due: string, todayKey: string): string {
  const diff = daysBetween(todayKey, due)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff < -1) return `${-diff}d late`
  if (diff < 7) return toUtc(due).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
  const sameYear = due.slice(0, 4) === todayKey.slice(0, 4)
  return toUtc(due).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: '2-digit' }),
    timeZone: 'UTC',
  })
}

/** Reschedule presets offered on every task's due chip and in bulk edit. */
export function reschedulePresets(todayKey: string): { label: string; value: string | null }[] {
  return [
    { label: 'Today', value: todayKey },
    { label: 'Tomorrow', value: addDays(todayKey, 1) },
    { label: 'Next Monday', value: nextWeekday(todayKey, 1) },
    { label: 'In a week', value: addDays(todayKey, 7) },
    { label: 'No date', value: null },
  ]
}
