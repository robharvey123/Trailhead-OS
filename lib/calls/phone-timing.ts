export interface CallTimes {
  startedAt: number
  /** When the page first lost focus after dialling (the phone took over). */
  awayAt: number | null
  /** When the user came back to Trailhead, or tapped "Call ended". */
  endedAt: number | null
}

/** Rough call length in whole minutes: time away from the page, else time since dialling. */
export function callMinutes(call: CallTimes, now = Date.now()): number {
  const from = call.awayAt ?? call.startedAt
  const to = call.endedAt ?? now
  return Math.max(0, Math.round((to - from) / 60000))
}
