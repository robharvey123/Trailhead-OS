import type { EngagementTaskPriority } from '@/lib/types'
import { addDays, nextWeekday } from './dates'

// Quick add: type a task the way you'd say it and the shorthand becomes fields.
//
//   Chase Ash for cost breakdown fri !high #qola @fran
//
//   !urgent !high !low (or !u !h !l)    priority
//   ~45m ~1h ~1h30 ~1.5h               how long it takes (for the day planner)
//   @fran                               assignee, by first name or start of a name
//   #qola                               project, or engagement if no project matches
//   today, tomorrow, mon..sun, next week, in 3 days, 12/12, 12 dec
//                                       due date, at the end, or anywhere after by / on / due
//
// Dates only count at the end of the line, or straight after "by", "on" or "due",
// so "Review Monday report" stays as written.

export interface QuickAddPerson { id: string; name: string }
export interface QuickAddProject { id: string; name: string; engagement_id: string | null }
export interface QuickAddEngagement { id: string; name: string }

export type QuickAddToken =
  | { kind: 'due'; label: string; value: string }
  | { kind: 'priority'; label: string; value: EngagementTaskPriority }
  | { kind: 'assignee'; label: string; value: string }
  | { kind: 'project'; label: string; value: string; engagementId: string | null }
  | { kind: 'engagement'; label: string; value: string }
  | { kind: 'estimate'; label: string; value: number }

export interface QuickAddResult {
  title: string
  dueDate: string | null
  priority: EngagementTaskPriority | null
  assigneePersonId: string | null
  projectId: string | null
  engagementId: string | null
  /** Minutes, from ~45m / ~1h30. */
  estimateMinutes: number | null
  tokens: QuickAddToken[]
}

const PRIORITY_WORDS: Record<string, EngagementTaskPriority> = {
  urgent: 'urgent', u: 'urgent', '!!': 'urgent',
  high: 'high', h: 'high', '!': 'high',
  normal: 'normal', n: 'normal',
  low: 'low', l: 'low',
}

const DAY_WORDS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}

const DATE_LEADS = new Set(['by', 'on', 'due'])

/** "~45m", "~1h", "~1h30", "~1.5h", "~90" to minutes, or null. */
export function readEstimate(word: string): number | null {
  const m = word.toLowerCase().match(/^~(?:(\d+(?:\.\d+)?)h(?:(\d{1,2})m?)?|(\d+)(?:m|min|mins)?)$/)
  if (!m) return null
  const minutes = m[1] != null ? Math.round(Number(m[1]) * 60) + Number(m[2] ?? 0) : Number(m[3])
  return minutes > 0 && minutes <= 960 ? minutes : null
}

function estimateLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  const h = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${h}h${String(rest).padStart(2, '0')}` : `${h}h`
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** A day and month with no year means the next time that date comes round. */
function dayMonth(day: number, month: number, todayKey: string, year?: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  let y = year ?? Number(todayKey.slice(0, 4))
  if (year !== undefined && year < 100) y = 2000 + year
  let key = `${y}-${pad(month)}-${pad(day)}`
  // Reject 31/02 and friends: Date rolls them over.
  const check = new Date(Date.UTC(y, month - 1, day))
  if (check.getUTCMonth() !== month - 1) return null
  if (year === undefined && key < todayKey) {
    key = `${y + 1}-${pad(month)}-${pad(day)}`
  }
  return key
}

/**
 * Try to read a date from the start of `words`. Returns the date and how many
 * words it used, or null.
 */
export function readDate(words: string[], todayKey: string): { value: string; used: number } | null {
  const w0 = (words[0] ?? '').toLowerCase().replace(/[.,]$/, '')
  const w1 = (words[1] ?? '').toLowerCase().replace(/[.,]$/, '')
  const w2 = (words[2] ?? '').toLowerCase().replace(/[.,]$/, '')

  if (w0 === 'today' || w0 === 'tod' || w0 === 'tonight') return { value: todayKey, used: 1 }
  if (w0 === 'tomorrow' || w0 === 'tmrw' || w0 === 'tmr' || w0 === 'tom') return { value: addDays(todayKey, 1), used: 1 }
  if (w0 === 'eow') return { value: nextWeekdayOrToday(todayKey, 5), used: 1 }
  if (w0 === 'next' && w1 === 'week') return { value: nextWeekday(todayKey, 1), used: 2 }
  if (w0 === 'next' && w1 === 'month') {
    const [y, m] = todayKey.split('-').map(Number)
    const ny = m === 12 ? y + 1 : y
    const nm = m === 12 ? 1 : m + 1
    return { value: `${ny}-${pad(nm)}-01`, used: 2 }
  }
  if (w0 === 'next' && w1 in DAY_WORDS) return { value: nextWeekday(todayKey, DAY_WORDS[w1]), used: 2 }
  if (w0 in DAY_WORDS) return { value: nextWeekday(todayKey, DAY_WORDS[w0]), used: 1 }

  if (w0 === 'in' && /^\d+$/.test(w1)) {
    const n = Number(w1)
    if (/^days?$/.test(w2)) return { value: addDays(todayKey, n), used: 3 }
    if (/^weeks?$/.test(w2)) return { value: addDays(todayKey, n * 7), used: 3 }
  }

  // 12/12, 12/12/26, 12/12/2026, 12-12
  const slash = w0.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/)
  if (slash) {
    const v = dayMonth(Number(slash[1]), Number(slash[2]), todayKey, slash[3] ? Number(slash[3]) : undefined)
    if (v) return { value: v, used: 1 }
  }

  // 2026-12-12
  if (/^\d{4}-\d{2}-\d{2}$/.test(w0)) {
    const [y, m, d] = w0.split('-').map(Number)
    const v = dayMonth(d, m, todayKey, y)
    if (v) return { value: v, used: 1 }
  }

  // 12 dec, 12th dec
  const dayNum = w0.match(/^(\d{1,2})(?:st|nd|rd|th)?$/)
  if (dayNum && w1 in MONTHS) {
    const v = dayMonth(Number(dayNum[1]), MONTHS[w1], todayKey)
    if (v) return { value: v, used: 2 }
  }
  // dec 12
  if (w0 in MONTHS && /^\d{1,2}(?:st|nd|rd|th)?$/.test(w1)) {
    const v = dayMonth(parseInt(w1, 10), MONTHS[w0], todayKey)
    if (v) return { value: v, used: 2 }
  }

  return null
}

function nextWeekdayOrToday(todayKey: string, day: number): string {
  const d = new Date(`${todayKey}T00:00:00Z`).getUTCDay()
  return d === day ? todayKey : nextWeekday(todayKey, day)
}

function matchPerson(handle: string, people: QuickAddPerson[]): QuickAddPerson | null {
  const h = norm(handle)
  if (!h) return null
  const first = people.filter((p) => norm(p.name.split(/\s+/)[0] ?? '') === h)
  if (first.length === 1) return first[0]
  const starts = people.filter((p) => p.name.split(/\s+/).some((part) => norm(part).startsWith(h)) || norm(p.name).startsWith(h))
  return starts.length === 1 ? starts[0] : first[0] ?? starts[0] ?? null
}

function matchByName<T extends { name: string }>(handle: string, rows: T[]): T | null {
  const h = norm(handle)
  if (!h) return null
  const exact = rows.find((r) => norm(r.name) === h)
  if (exact) return exact
  const starts = rows.filter((r) => norm(r.name).startsWith(h))
  if (starts.length) return starts.sort((a, b) => a.name.length - b.name.length)[0]
  const contains = rows.filter((r) => norm(r.name).includes(h))
  if (contains.length) return contains.sort((a, b) => a.name.length - b.name.length)[0]
  return null
}

function dateLabel(value: string, todayKey: string): string {
  if (value === todayKey) return 'Today'
  if (value === addDays(todayKey, 1)) return 'Tomorrow'
  const d = new Date(`${value}T00:00:00Z`)
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function parseQuickAdd(
  input: string,
  ctx: {
    todayKey: string
    people?: QuickAddPerson[]
    projects?: QuickAddProject[]
    engagements?: QuickAddEngagement[]
  }
): QuickAddResult {
  const people = ctx.people ?? []
  const projects = ctx.projects ?? []
  const engagements = ctx.engagements ?? []

  const result: QuickAddResult = {
    title: '',
    dueDate: null,
    priority: null,
    assigneePersonId: null,
    projectId: null,
    engagementId: null,
    estimateMinutes: null,
    tokens: [],
  }

  const words = input.trim().split(/\s+/).filter(Boolean)
  const kept: string[] = []

  // Pass 1: the sigils (!, @, #) can sit anywhere.
  for (const word of words) {
    if (word.startsWith('!') && word.length > 1) {
      const key = word.slice(1).toLowerCase()
      const p = PRIORITY_WORDS[key]
      if (p) {
        result.priority = p
        continue
      }
    }
    if (word === '!!!') { result.priority = 'urgent'; continue }
    if (word.startsWith('~')) {
      const minutes = readEstimate(word)
      if (minutes) {
        result.estimateMinutes = minutes
        result.tokens.push({ kind: 'estimate', label: estimateLabel(minutes), value: minutes })
        continue
      }
    }
    if (word.startsWith('@') && word.length > 1 && people.length) {
      const person = matchPerson(word.slice(1), people)
      if (person) {
        result.assigneePersonId = person.id
        result.tokens.push({ kind: 'assignee', label: person.name, value: person.id })
        continue
      }
    }
    if (word.startsWith('#') && word.length > 1) {
      const handle = word.slice(1)
      const project = matchByName(handle, projects)
      if (project) {
        result.projectId = project.id
        result.engagementId = project.engagement_id
        result.tokens.push({ kind: 'project', label: project.name, value: project.id, engagementId: project.engagement_id })
        continue
      }
      const engagement = matchByName(handle, engagements)
      if (engagement) {
        result.engagementId = engagement.id
        result.tokens.push({ kind: 'engagement', label: engagement.name, value: engagement.id })
        continue
      }
    }
    kept.push(word)
  }

  // Pass 2: a date after by / on / due, anywhere.
  for (let i = 0; i < kept.length - 1 && !result.dueDate; i++) {
    if (!DATE_LEADS.has(kept[i].toLowerCase())) continue
    const d = readDate(kept.slice(i + 1), ctx.todayKey)
    if (d) {
      result.dueDate = d.value
      kept.splice(i, d.used + 1)
    }
  }

  // Pass 3: a date at the very end (try the longest phrase first).
  if (!result.dueDate) {
    for (const n of [3, 2, 1]) {
      if (kept.length <= n) continue // never eat the whole title
      const tail = kept.slice(-n)
      const d = readDate(tail, ctx.todayKey)
      if (d && d.used === n) {
        result.dueDate = d.value
        kept.splice(kept.length - n, n)
        break
      }
    }
  }

  if (result.dueDate) result.tokens.unshift({ kind: 'due', label: dateLabel(result.dueDate, ctx.todayKey), value: result.dueDate })
  if (result.priority) {
    const label = result.priority.charAt(0).toUpperCase() + result.priority.slice(1)
    result.tokens.push({ kind: 'priority', label, value: result.priority })
  }

  result.title = kept.join(' ').replace(/\s+([,.;:])/g, '$1').trim()
  return result
}
