// Action items from Trailhead Notes' enhanced notes, and who they belong to.
//
// The Mac app's enhance prompt writes one checkbox per action under an
// "## Actions" heading, in the form `- [ ] Action (Owner, due date)`. The
// brackets are optional and may hold an owner, a date, or both. This is the
// same reading the app's Send to OS dialog does (src/helpers/trailheadOs.js),
// kept in step so both sides see the same actions.

export interface ParsedAction {
  text: string
  owner: string | null
  dueText: string | null
  dueDate: string | null
  done: boolean
}

function sectionBody(markdown: string, heading: string): string[] {
  const lines = String(markdown || '').split(/\r?\n/)
  const re = new RegExp(`^#{1,6}\\s+${heading}\\s*$`, 'i')
  const start = lines.findIndex((line) => re.test(line.trim()))
  if (start === -1) return []
  const body: string[] = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,6}\s+/.test(lines[i].trim())) break
    body.push(lines[i])
  }
  return body
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
}
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/**
 * A stated due date as YYYY-MM-DD, relative to the meeting day. Understands ISO
 * dates, "14 November", "14 Nov 2026", weekday names (the next one after the
 * meeting), "today" and "tomorrow". Anything else is null.
 */
export function parseDueDate(text: string | null | undefined, meetingDate: Date = new Date()): string | null {
  const value = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/^(by|on|before|due)\s+/, '')
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value

  const base = new Date(Date.UTC(meetingDate.getUTCFullYear(), meetingDate.getUTCMonth(), meetingDate.getUTCDate()))
  if (value === 'today') return isoDate(base)
  if (value === 'tomorrow') {
    base.setUTCDate(base.getUTCDate() + 1)
    return isoDate(base)
  }

  const weekday = WEEKDAYS.indexOf(value.replace(/^next\s+/, ''))
  if (weekday !== -1) {
    const ahead = (weekday - base.getUTCDay() + 7) % 7 || 7
    base.setUTCDate(base.getUTCDate() + ahead)
    return isoDate(base)
  }

  const dayMonth = value.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?(?:\s+(\d{4}))?$/)
  if (dayMonth) {
    const month = MONTHS[dayMonth[2].slice(0, 3)]
    if (month === undefined) return null
    const day = Number(dayMonth[1])
    let year = dayMonth[3] ? Number(dayMonth[3]) : base.getUTCFullYear()
    let date = new Date(Date.UTC(year, month, day))
    if (!dayMonth[3] && date < base) date = new Date(Date.UTC((year += 1), month, day))
    if (date.getUTCMonth() !== month || date.getUTCDate() !== day) return null
    return isoDate(date)
  }
  return null
}

/** Reads the Actions section of enhanced notes. */
export function parseActions(markdown: string | null | undefined, meetingDate: Date = new Date()): ParsedAction[] {
  const actions: ParsedAction[] = []
  for (const raw of sectionBody(markdown ?? '', 'Actions')) {
    const item = raw.match(/^\s*[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/)
    if (!item) continue
    let text = item[2].trim()
    if (!text || /^none recorded\.?$/i.test(text)) continue

    let owner: string | null = null
    let dueText: string | null = null
    const trailing = text.match(/^(.*\S)\s*\(([^()]*)\)\s*\.?$/)
    if (trailing) {
      const parts = trailing[2].split(',').map((p) => p.trim()).filter(Boolean)
      const dateIndex = parts.findIndex((p) => parseDueDate(p, meetingDate))
      if (dateIndex !== -1) dueText = parts.splice(dateIndex, 1)[0]
      const rest = parts.join(', ')
      if (rest && rest.length <= 40 && !/\b(stated|tbd|unknown|unclear)\b/i.test(rest)) owner = rest
      if (owner || dueText) text = trailing[1].trim()
    }

    actions.push({
      text: text.replace(/\.$/, ''),
      owner,
      dueText,
      dueDate: dueText ? parseDueDate(dueText, meetingDate) : null,
      done: item[1] === 'x' || item[1] === 'X',
    })
  }
  return actions
}

export interface OwnerCandidate {
  id: string
  full_name: string
  /** The OS owner (Rob). "Me", and the owner's own name, map to this person. */
  isOwner?: boolean
}

const NICKNAMES: Record<string, string[]> = {
  francesca: ['fran', 'frankie', 'cesca'],
  frederick: ['freddie', 'fred', 'freddy'],
  robert: ['rob', 'bob', 'robbie'],
}

function nameKeys(fullName: string): string[] {
  const first = fullName.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  if (!first) return []
  const keys = new Set([first, fullName.trim().toLowerCase()])
  for (const [formal, short] of Object.entries(NICKNAMES)) {
    if (first === formal || short.includes(first)) {
      keys.add(formal)
      short.forEach((s) => keys.add(s))
    }
  }
  return [...keys]
}

/**
 * The person an action's owner text refers to. "Me"/"I" is the OS owner;
 * a first name, full name or common nickname matches a person when exactly one
 * person fits. "Them", "both" and anything ambiguous stay unassigned.
 */
export function matchOwner(owner: string | null | undefined, people: OwnerCandidate[]): string | null {
  const value = String(owner || '').trim().toLowerCase()
  if (!value) return null
  if (/^(me|i|myself|rob \(me\))$/.test(value)) return people.find((p) => p.isOwner)?.id ?? null
  // Several owners ("Me and Vince") stay unassigned.
  if (/[,&/]|\band\b/.test(value)) return null
  // Notes name the owner ("Rob"): that is the owner even if a namesake exists.
  const ownerPerson = people.find((p) => p.isOwner)
  if (ownerPerson && nameKeys(ownerPerson.full_name).includes(value)) return ownerPerson.id
  const hits = people.filter((p) => nameKeys(p.full_name).includes(value))
  return hits.length === 1 ? hits[0].id : null
}
