// London wall-clock helpers for the planner. Pure, so they run on server and client.

import { addDays, daysBetween } from '@/lib/tasks/dates'
import { londonDateTime, londonKeyOf, londonTimeOf } from '@/lib/tasks/reminders'

/** An instant as minutes after London midnight on `dateKey` (can be <0 or >1440). */
export function minutesOnDay(iso: string, dateKey: string): number {
  const key = londonKeyOf(iso)
  const [h, m] = londonTimeOf(iso).split(':').map(Number)
  return daysBetween(dateKey, key) * 1440 + h * 60 + m
}

/** Minutes after London midnight on `dateKey` back to an ISO instant. */
export function minutesToIso(dateKey: string, minutes: number): string {
  const dayOffset = Math.floor(minutes / 1440)
  const within = minutes - dayOffset * 1440
  return londonDateTime(addDays(dateKey, dayOffset), Math.floor(within / 60), within % 60).toISOString()
}

/** London midnight to midnight for a day, as ISO instants. */
export function dayBounds(dateKey: string): { start: string; end: string } {
  return { start: londonDateTime(dateKey, 0, 0).toISOString(), end: londonDateTime(addDays(dateKey, 1), 0, 0).toISOString() }
}
