// Pure helpers for Daily call sessions (unit tested).

import type { DailySession } from './daily'

export interface CallSummary {
  startedAt: string
  endedAt: string
  durationSeconds: number
  names: string[]
}

/**
 * One summary across a room's sessions, ignoring sessions with only one
 * person in them (someone testing their camera, or waiting for a no-show).
 * Null when nobody ever met.
 */
export function summariseSessions(sessions: DailySession[]): CallSummary | null {
  const real = sessions.filter((s) => new Set(s.participants.map((p) => p.participant_id)).size >= 2)
  if (real.length === 0) return null
  const start = Math.min(...real.map((s) => s.start_time))
  const end = Math.max(...real.map((s) => s.start_time + s.duration))
  const names: string[] = []
  const seen = new Set<string>()
  for (const s of real) {
    for (const p of s.participants) {
      const name = (p.user_name ?? '').trim()
      const key = name.toLowerCase()
      if (!name || seen.has(key)) continue
      seen.add(key)
      names.push(name)
    }
  }
  return {
    startedAt: new Date(start * 1000).toISOString(),
    endedAt: new Date(end * 1000).toISOString(),
    durationSeconds: Math.max(0, Math.round(end - start)),
    names,
  }
}

/** Room expiry: two hours after a scheduled call ends, and never under six hours from now. */
export function roomExpiry(now: Date, scheduledEnd?: Date | null): Date {
  const floor = now.getTime() + 6 * 60 * 60 * 1000
  const fromEvent = scheduledEnd ? scheduledEnd.getTime() + 2 * 60 * 60 * 1000 : 0
  return new Date(Math.max(floor, fromEvent))
}
