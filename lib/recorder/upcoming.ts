// Calls that are about to start, or have just started, for the "take this
// call in the OS" prompt.

export type CallKind = 'daily' | 'meet' | 'zoom' | 'teams' | 'link' | 'none'

export interface UpcomingCall {
  eventId: string
  title: string
  startAt: string
  endAt: string
  kind: CallKind
  /** Where to join: a Meet/Zoom/Teams link. Null for a Trailhead call (joined by room) or no link. */
  joinUrl: string | null
  callRoomId: string | null
}

const LINK_RE = /https:\/\/[^\s<>"')]+/gi

/** The call's join link and what kind of call it is, from the event's fields. */
export function callLink(fields: Array<string | null | undefined>): { kind: CallKind; url: string | null } {
  const urls = fields.flatMap((f) => (f ? f.match(LINK_RE) ?? [] : []))
  const pick = (re: RegExp) => urls.find((u) => re.test(u)) ?? null
  const meet = pick(/^https:\/\/meet\.google\.com\//i)
  if (meet) return { kind: 'meet', url: meet }
  const zoom = pick(/^https:\/\/([\w-]+\.)?zoom\.us\/(j|my|w)\//i)
  if (zoom) return { kind: 'zoom', url: zoom }
  const teams = pick(/^https:\/\/teams\.(microsoft|live)\.com\//i)
  if (teams) return { kind: 'teams', url: teams }
  return { kind: 'none', url: null }
}

/** Prompt from 3 minutes before the start until 15 minutes after it. */
export const PROMPT_BEFORE_MS = 3 * 60 * 1000
export const PROMPT_AFTER_MS = 15 * 60 * 1000

export function inPromptWindow(startAt: string, now = Date.now()): boolean {
  const start = Date.parse(startAt)
  return start - PROMPT_BEFORE_MS <= now && now <= start + PROMPT_AFTER_MS
}
