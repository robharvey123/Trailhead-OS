/**
 * Pure helpers behind the projects list and project page: tabs, milestone
 * state and the plan timeline. Unit-tested in view.test.ts.
 */
import { daysBetween, shortDate, type Tone } from '@/lib/engagements/view'

export type ProjectTab = 'active' | 'planning' | 'on_hold' | 'done' | 'all'

export const PROJECT_TABS: Array<{ value: ProjectTab; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'planning', label: 'Planning' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'done', label: 'Done' },
  { value: 'all', label: 'All' },
]

export function projectTabFor(status: string): Exclude<ProjectTab, 'all'> {
  if (status === 'active') return 'active'
  if (status === 'planning') return 'planning'
  if (status === 'on_hold') return 'on_hold'
  return 'done'
}

export const PROJECT_STATUS_LABEL: Record<string, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const PROJECT_STATUS_TONE: Record<string, 'green' | 'amber' | 'grey' | 'accent'> = {
  planning: 'grey',
  active: 'green',
  on_hold: 'amber',
  completed: 'accent',
  cancelled: 'grey',
}

export type MilestoneLike = { id: string; title: string; due_date: string; status: string }

/** A milestone's date line: "In 5 days", "3 days late", "Achieved". */
export function milestoneState(m: MilestoneLike, today: string): { note: string; tone: Tone } {
  if (m.status === 'achieved') return { note: 'Achieved', tone: 'ok' }
  if (m.status === 'missed') return { note: 'Missed', tone: 'late' }
  const d = daysBetween(today, m.due_date)
  if (d === null) return { note: '', tone: 'muted' }
  if (d < 0) return { note: `${-d} day${d === -1 ? '' : 's'} late`, tone: 'late' }
  if (d === 0) return { note: 'Due today', tone: 'soon' }
  if (d <= 14) return { note: `In ${d} day${d === 1 ? '' : 's'}`, tone: 'soon' }
  return { note: shortDate(m.due_date), tone: 'muted' }
}

/** The next milestone that isn't achieved or missed, earliest first. Late ones come first. */
export function nextMilestone<T extends MilestoneLike>(milestones: T[]): T | null {
  return [...milestones].filter((m) => m.status === 'pending').sort((a, b) => a.due_date.localeCompare(b.due_date))[0] ?? null
}

/** How far through its dates a project is, and how it reads. */
export function timelineState(start: string | null, end: string | null, today: string, ended: boolean): { pct: number | null; label: string; note: string | null; tone: Tone } {
  if (!start && !end) return { pct: null, label: 'No dates set', note: null, tone: 'muted' }
  const label = start && end ? `${shortDate(start, { year: false })} to ${shortDate(end)}` : start ? `From ${shortDate(start)}` : `Until ${shortDate(end)}`
  if (!start || !end) return { pct: null, label, note: null, tone: 'muted' }
  const total = daysBetween(start, end) ?? 0
  const gone = daysBetween(start, today) ?? 0
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((gone / total) * 100))) : 100
  if (ended) return { pct: 100, label, note: null, tone: 'muted' }
  const left = daysBetween(today, end) ?? 0
  if (left < 0) return { pct, label, note: `${-left} day${left === -1 ? '' : 's'} past end`, tone: 'late' }
  if (gone < 0) return { pct: 0, label, note: `Starts in ${-gone} day${gone === -1 ? '' : 's'}`, tone: 'muted' }
  return { pct, label, note: `${left} day${left === 1 ? '' : 's'} left`, tone: left <= 7 ? 'soon' : 'muted' }
}

/**
 * Lays phases and milestones on one axis for the plan chart. Positions are
 * percentages of the span from the earliest to the latest date on the plan.
 */
export function planAxis(input: {
  projectStart: string | null
  projectEnd: string | null
  phases: Array<{ id: string; start_date: string | null; end_date: string | null }>
  milestones: Array<{ id: string; due_date: string }>
  today: string
}): {
  start: string
  end: string
  phases: Record<string, { left: number; width: number } | null>
  milestones: Record<string, number>
  today: number | null
  months: Array<{ label: string; left: number }>
} | null {
  const dates = [
    input.projectStart,
    input.projectEnd,
    ...input.phases.flatMap((p) => [p.start_date, p.end_date]),
    ...input.milestones.map((m) => m.due_date),
  ].filter((d): d is string => Boolean(d))
  if (dates.length < 2) return null
  const start = dates.reduce((a, b) => (a < b ? a : b))
  const end = dates.reduce((a, b) => (a > b ? a : b))
  const span = daysBetween(start, end) ?? 0
  if (span <= 0) return null
  const at = (d: string) => ((daysBetween(start, d) ?? 0) / span) * 100

  const phases: Record<string, { left: number; width: number } | null> = {}
  for (const p of input.phases) {
    if (!p.start_date && !p.end_date) {
      phases[p.id] = null
      continue
    }
    const s = at(p.start_date ?? p.end_date!)
    const e = at(p.end_date ?? p.start_date!)
    phases[p.id] = { left: s, width: Math.max(e - s, 1.5) }
  }
  const milestones: Record<string, number> = {}
  for (const m of input.milestones) milestones[m.id] = at(m.due_date)

  const t = at(input.today)
  const months: Array<{ label: string; left: number }> = []
  const cursor = new Date(`${start.slice(0, 7)}-01T00:00:00Z`)
  cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  while (cursor.toISOString().slice(0, 10) <= end) {
    const iso = cursor.toISOString().slice(0, 10)
    months.push({ label: cursor.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }), left: at(iso) })
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return { start, end, phases, milestones, today: t >= 0 && t <= 100 ? t : null, months }
}

// ── Engagement vs project ─────────────────────────────────────────────────
// An engagement is the commercial relationship (client, contract, rates,
// hours, tier 1 fees, invoicing). A project is a piece of delivery (phases,
// milestones, plan, tasks). A project either sits under one engagement or
// stands alone (internal builds). Commercial facts are read from the
// engagement, never kept twice on the project.

export type ClientRef = { id: string; name: string }

/**
 * The client a project is for. A linked project takes its engagement's end
 * client; the project's own account only counts for a standalone project, or
 * for an engagement with no end client (internal engagements).
 */
export function projectClient(
  own: ClientRef | null,
  engagement: { id: string; end_client: ClientRef | null } | null
): { client: ClientRef | null; fromEngagement: boolean } {
  if (engagement?.end_client) return { client: engagement.end_client, fromEngagement: true }
  return { client: own, fromEngagement: false }
}

/** Short line for the project header and list when there is no engagement. */
export const STANDALONE_NOTE = 'Standalone'
