import ical from 'node-ical'

/**
 * Reading a meeting invite (iMIP: RFC 6047) out of an email's text/calendar part.
 * Pure helpers, no Google calls, so they can be unit tested.
 */

export type InviteMethod = 'REQUEST' | 'CANCEL' | 'REPLY' | 'PUBLISH' | 'COUNTER' | 'OTHER'

export interface IcsPerson {
  email: string
  name: string | null
  /** PARTSTAT, e.g. NEEDS-ACTION / ACCEPTED (attendees only). */
  partstat?: string | null
}

export interface ParsedInvite {
  method: InviteMethod
  uid: string
  sequence: number
  summary: string | null
  description: string | null
  location: string | null
  /** UTC ISO instants (all-day events: midnight UTC of the date). */
  start: string | null
  end: string | null
  allDay: boolean
  /** Set when the invite is for one occurrence of a series. */
  recurrenceId: string | null
  /** Raw RRULE when the invite is for a whole series. */
  rrule: string | null
  organizer: IcsPerson | null
  attendees: IcsPerson[]
}

/** RFC 5545 line unfolding: a CRLF followed by a space or tab continues the previous line. */
export function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

function unescapeText(v: string): string {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1')
}

interface IcsProp {
  name: string
  params: Record<string, string>
  value: string
}

function parseLine(line: string): IcsProp | null {
  // NAME;PARAM=a;PARAM2="b:c":VALUE  (colons can sit inside quoted params)
  let inQuote = false
  let split = -1
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuote = !inQuote
    else if (ch === ':' && !inQuote) {
      split = i
      break
    }
  }
  if (split < 0) return null
  const head = line.slice(0, split)
  const value = line.slice(split + 1)
  const [name, ...rawParams] = head.split(';')
  const params: Record<string, string> = {}
  for (const p of rawParams) {
    const eq = p.indexOf('=')
    if (eq < 0) continue
    params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: name.toUpperCase(), params, value }
}

function person(prop: IcsProp): IcsPerson | null {
  const email = prop.value.replace(/^mailto:/i, '').trim().toLowerCase()
  if (!email || !email.includes('@')) return null
  return {
    email,
    name: prop.params.CN ? unescapeText(prop.params.CN) : null,
    partstat: prop.params.PARTSTAT ? prop.params.PARTSTAT.toUpperCase() : null,
  }
}

function iso(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
  return null
}

/** Parse the first VEVENT of an invite. Null when there is no usable event. */
export function parseInviteIcs(text: string): ParsedInvite | null {
  if (!/BEGIN:VEVENT/i.test(text)) return null
  const lines = unfoldIcs(text)

  let method: InviteMethod = 'OTHER'
  let inEvent = false
  let depth = 0
  const props: IcsProp[] = []
  for (const line of lines) {
    const upper = line.toUpperCase()
    if (upper.startsWith('METHOD:') && !inEvent) {
      const m = upper.slice(7).trim()
      method = (['REQUEST', 'CANCEL', 'REPLY', 'PUBLISH', 'COUNTER'] as const).find((x) => x === m) ?? 'OTHER'
      continue
    }
    if (upper.startsWith('BEGIN:VEVENT')) {
      if (props.length) break // first event only
      inEvent = true
      continue
    }
    if (!inEvent) continue
    if (upper.startsWith('END:VEVENT')) break
    // Skip nested components (VALARM).
    if (upper.startsWith('BEGIN:')) depth++
    else if (upper.startsWith('END:')) depth--
    else if (depth === 0) {
      const p = parseLine(line)
      if (p) props.push(p)
    }
  }

  const first = (name: string) => props.find((p) => p.name === name)
  const uid = first('UID')?.value.trim()
  if (!uid) return null

  // node-ical handles TZID (incl. Outlook's Windows zone names) and DATE values.
  let start: string | null = null
  let end: string | null = null
  let allDay = false
  try {
    const parsed = ical.sync.parseICS(text)
    const ev = Object.values(parsed).find((c): c is ical.VEvent => c?.type === 'VEVENT')
    if (ev) {
      start = iso(ev.start)
      end = iso(ev.end)
      allDay = Boolean((ev.start as unknown as { dateOnly?: boolean } | undefined)?.dateOnly)
    }
  } catch {
    /* fall through with no times */
  }
  if (!allDay) allDay = first('DTSTART')?.params.VALUE?.toUpperCase() === 'DATE'
  if (start && !end) {
    end = new Date(new Date(start).getTime() + (allDay ? 86_400_000 : 3_600_000)).toISOString()
  }

  const recurrence = first('RECURRENCE-ID')
  const organizerProp = first('ORGANIZER')

  return {
    method,
    uid,
    sequence: Number.parseInt(first('SEQUENCE')?.value ?? '0', 10) || 0,
    summary: first('SUMMARY') ? unescapeText(first('SUMMARY')!.value) : null,
    description: first('DESCRIPTION') ? unescapeText(first('DESCRIPTION')!.value) : null,
    location: first('LOCATION') ? unescapeText(first('LOCATION')!.value) || null : null,
    start,
    end,
    allDay,
    recurrenceId: recurrence ? recurrence.value.trim() : null,
    rrule: first('RRULE')?.value ?? null,
    organizer: organizerProp ? person(organizerProp) : null,
    attendees: props.filter((p) => p.name === 'ATTENDEE').map(person).filter((p): p is IcsPerson => p !== null),
  }
}

export type RsvpResponse = 'accepted' | 'tentative' | 'declined'

const PARTSTAT: Record<RsvpResponse, string> = {
  accepted: 'ACCEPTED',
  tentative: 'TENTATIVE',
  declined: 'DECLINED',
}

function icsStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function escapeText(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}

/** Fold long lines at 75 octets (RFC 5545 3.1). */
function fold(line: string): string {
  if (line.length <= 75) return line
  const out: string[] = [line.slice(0, 75)]
  for (let i = 75; i < line.length; i += 74) out.push(' ' + line.slice(i, i + 74))
  return out.join('\r\n')
}

/**
 * An iMIP REPLY for organisers whose invite never reached Google Calendar
 * (so Google can't send the response for us).
 */
export function buildInviteReply(
  invite: ParsedInvite,
  me: { email: string; name?: string | null },
  response: RsvpResponse,
  now = new Date()
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Trailhead OS//Mail RSVP//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    'METHOD:REPLY',
    'BEGIN:VEVENT',
    `UID:${invite.uid}`,
    `SEQUENCE:${invite.sequence}`,
    `DTSTAMP:${icsStamp(now)}`,
  ]
  if (invite.recurrenceId) lines.push(`RECURRENCE-ID:${invite.recurrenceId}`)
  if (invite.start) lines.push(invite.allDay ? `DTSTART;VALUE=DATE:${invite.start.slice(0, 10).replace(/-/g, '')}` : `DTSTART:${icsStamp(new Date(invite.start))}`)
  if (invite.end) lines.push(invite.allDay ? `DTEND;VALUE=DATE:${invite.end.slice(0, 10).replace(/-/g, '')}` : `DTEND:${icsStamp(new Date(invite.end))}`)
  if (invite.summary) lines.push(`SUMMARY:${escapeText(invite.summary)}`)
  if (invite.organizer) {
    const cn = invite.organizer.name ? `;CN="${invite.organizer.name.replace(/"/g, '')}"` : ''
    lines.push(`ORGANIZER${cn}:mailto:${invite.organizer.email}`)
  }
  const myCn = me.name ? `;CN="${me.name.replace(/"/g, '')}"` : ''
  lines.push(`ATTENDEE${myCn};PARTSTAT=${PARTSTAT[response]}:mailto:${me.email}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
