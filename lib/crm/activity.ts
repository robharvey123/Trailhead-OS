import type { MeetingNoteWithRelations } from '@/lib/db/meeting-notes'
import type { MeetingWithRelations } from '@/lib/db/meetings'
import type {
  Activity,
  EmailThread,
  Touchpoint,
  WhatsAppConversationWithMessages,
} from '@/lib/types'

/**
 * One activity feed for contact and account pages.
 *
 * Touchpoints, legacy activities, meetings (Trailhead Notes, Granola, Google
 * Meet, in-OS calls), Gemini meeting notes, email threads and WhatsApp chats
 * used to be six separate blocks. They are normalised here into one list,
 * newest first, so the page reads as a single history.
 */

export type FeedGroup = 'notes' | 'calls' | 'meetings' | 'emails' | 'messages'

export const FEED_GROUP_LABELS: Record<FeedGroup, string> = {
  notes: 'Notes',
  calls: 'Calls',
  meetings: 'Meetings',
  emails: 'Emails',
  messages: 'Messages',
}

export type FeedItem =
  | { kind: 'touchpoint'; id: string; at: string; group: FeedGroup; data: Touchpoint & { link?: 'direct' | 'account' } }
  | { kind: 'activity'; id: string; at: string; group: FeedGroup; data: Activity }
  | { kind: 'meeting'; id: string; at: string; group: 'meetings'; data: FeedMeeting }
  | { kind: 'meet_note'; id: string; at: string; group: 'meetings'; data: MeetingNoteWithRelations }
  | { kind: 'email'; id: string; at: string; group: 'emails'; data: EmailThread }
  | { kind: 'whatsapp'; id: string; at: string; group: 'messages'; data: WhatsAppConversationWithMessages }

/** A meeting in the feed. `link: 'account'` means it reached a contact page through the contact's account. */
export type FeedMeeting = MeetingWithRelations & { link?: 'direct' | 'account' }

const TOUCHPOINT_GROUP: Record<Touchpoint['type'], FeedGroup> = {
  call: 'calls',
  email: 'emails',
  message: 'messages',
  meeting: 'meetings',
  note: 'notes',
}

const ACTIVITY_GROUP: Record<Activity['type'], FeedGroup> = {
  Call: 'calls',
  Email: 'emails',
  Meeting: 'meetings',
  Note: 'notes',
  Task: 'notes',
}

// A Gemini note and the Meet it came from describe the same call. When a
// Google Meet meeting that already has its notes sits within this window, the
// older note is hidden. A Meet still waiting on Google keeps the note visible,
// otherwise the notes would show nowhere.
const MEET_DEDUPE_MS = 45 * 60 * 1000

export function buildFeed({
  touchpoints = [],
  activities = [],
  meetings = [],
  meetingNotes = [],
  emailThreads = [],
  whatsapp = [],
}: {
  touchpoints?: Array<Touchpoint & { link?: 'direct' | 'account' }>
  activities?: Activity[]
  meetings?: FeedMeeting[]
  meetingNotes?: MeetingNoteWithRelations[]
  emailThreads?: EmailThread[]
  whatsapp?: WhatsAppConversationWithMessages[]
}): FeedItem[] {
  const items: FeedItem[] = []

  for (const t of touchpoints) {
    items.push({ kind: 'touchpoint', id: `tp-${t.id}`, at: t.occurred_at, group: TOUCHPOINT_GROUP[t.type] ?? 'notes', data: t })
  }
  for (const a of activities) {
    items.push({ kind: 'activity', id: `act-${a.id}`, at: a.activity_date || a.created_at, group: ACTIVITY_GROUP[a.type] ?? 'notes', data: a })
  }
  const meetTimes: number[] = []
  for (const m of meetings) {
    const at = m.meeting_date ?? m.created_at
    if (m.source === 'google_meet' && m.summary_md?.trim()) meetTimes.push(new Date(at).getTime())
    items.push({ kind: 'meeting', id: `mtg-${m.id}`, at, group: 'meetings', data: m })
  }
  for (const n of meetingNotes) {
    const t = new Date(n.occurred_at).getTime()
    if (meetTimes.some((m) => Math.abs(m - t) <= MEET_DEDUPE_MS)) continue
    items.push({ kind: 'meet_note', id: `mn-${n.id}`, at: n.occurred_at, group: 'meetings', data: n })
  }
  for (const e of emailThreads) {
    items.push({ kind: 'email', id: `em-${e.gmail_thread_id}`, at: e.last_at, group: 'emails', data: e })
  }
  for (const w of whatsapp) {
    const at = w.last_message_at ?? w.messages[0]?.occurred_at ?? w.updated_at
    items.push({ kind: 'whatsapp', id: `wa-${w.id}`, at, group: 'messages', data: w })
  }

  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

export function countByGroup(items: FeedItem[]): Record<FeedGroup, number> {
  const out: Record<FeedGroup, number> = { notes: 0, calls: 0, meetings: 0, emails: 0, messages: 0 }
  for (const i of items) out[i.group] += 1
  return out
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Heading for the bucket an item falls in: Today, Yesterday, This week, or a month. */
export function bucketLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  const today = startOfDay(now)
  const day = startOfDay(d)
  const diffDays = Math.round((today - day) / 86_400_000)
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return 'This week'
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return 'Earlier this month'
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}

/** "Today", "3 days ago", "2 weeks ago", "4 months ago". */
export function relativeAgo(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null
  const diffDays = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000)
  if (diffDays <= 0) return 'today'
  if (diffDays === 1) return 'yesterday'
  if (diffDays < 14) return `${diffDays} days ago`
  if (diffDays < 60) return `${Math.round(diffDays / 7)} weeks ago`
  if (diffDays < 365) return `${Math.round(diffDays / 30)} months ago`
  const years = Math.round(diffDays / 365)
  return years === 1 ? 'a year ago' : `${years} years ago`
}

/** Time of an item for its row: "14:05" today, "Tue 14:05" this week, else "3 Nov". */
export function itemTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (diffDays <= 0) return hm
  if (diffDays < 7) return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${hm}`
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

/** Plain-text first lines of a markdown summary, for a row snippet. */
export function mdSnippet(md: string | null | undefined, max = 220): string {
  if (!md) return ''
  const lines = md
    .replace(/```[\s\S]*?```/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*#{1,6}\s/.test(l)) // headings like "## Summary" add nothing to a preview
    .map((l) =>
      l
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
        .replace(/\[(.*?)\]\(.*?\)/g, '$1')
        .replace(/[*_`>]/g, '')
        .trim(),
    )
    .filter(Boolean)
  const text = lines.map((l) => (/[.!?:;]$/.test(l) ? l : `${l}.`)).join(' ')
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** Splits a one-box log entry into a subject (first line) and body (the rest). */
export function splitEntry(text: string): { subject: string; body: string } {
  const trimmed = text.trim()
  const nl = trimmed.indexOf('\n')
  if (nl === -1) {
    if (trimmed.length <= 90) return { subject: trimmed, body: '' }
    // A long single line: keep the whole thing as the body, subject is its start.
    const cut = trimmed.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    return { subject: `${(sp > 40 ? cut.slice(0, sp) : cut).trimEnd()}…`, body: trimmed }
  }
  return { subject: trimmed.slice(0, nl).trim(), body: trimmed.slice(nl + 1).trim() }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}
