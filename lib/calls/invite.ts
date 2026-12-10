// Call invites: the email text and the calendar file that go out with a
// Trailhead video call link. Pure functions, so they are easy to test.

export interface InviteDetails {
  /** Stable id for the calendar entry (the call room id). */
  uid: string
  title: string
  url: string
  /** null = the call is happening now, so no calendar file. */
  start: Date | null
  end: Date | null
  organizerEmail?: string | null
  organizerName?: string | null
  /** First name of the main recipient, for the greeting. */
  greetingName?: string | null
}

const LONDON = 'Europe/London'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** "Thu 11 Dec, 14:00 to 14:30 (UK time)" */
export function formatCallWhen(start: Date, end: Date): string {
  const day = start.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: LONDON })
  const time = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: LONDON })
  return `${day}, ${time(start)} to ${time(end)} (UK time)`
}

export function inviteSubject(d: InviteDetails): string {
  if (!d.start || !d.end) return `Video call link: ${d.title}`
  const day = d.start.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: LONDON })
  const time = d.start.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: LONDON })
  return `Invitation: ${d.title}, ${day} ${time}`
}

/** The editable email body (HTML fragment; the compose sheet adds the signature). */
export function inviteBodyHtml(d: InviteDetails): string {
  const hi = d.greetingName?.trim() ? `Hi ${escapeHtml(d.greetingName.trim())},` : 'Hi,'
  const url = escapeHtml(d.url)
  const lines = [`<p>${hi}</p>`]
  if (d.start && d.end) {
    lines.push(`<p>Here's the link for our call on ${escapeHtml(formatCallWhen(d.start, d.end))}. The calendar invite is attached.</p>`)
  } else {
    lines.push(`<p>I'm on the call now. Join here whenever you're ready:</p>`)
  }
  lines.push(`<p><a href="${url}"><strong>Join the video call</strong></a><br>${url}</p>`)
  lines.push(`<p>It opens in your browser, so there's nothing to install. Click "Join" and I'll let you in.</p>`)
  return lines.join('')
}

/** RFC 5545 UTC timestamp: 20261211T140000Z */
export function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** Escape TEXT values (RFC 5545 3.3.11). */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

/** Fold lines over 75 octets (RFC 5545 3.1). */
export function foldIcsLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8')
  if (bytes.length <= 75) return line
  const out: string[] = []
  let current = ''
  let size = 0
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8')
    const limit = out.length === 0 ? 75 : 74 // continuation lines start with a space
    if (size + n > limit) {
      out.push(current)
      current = ''
      size = 0
    }
    current += ch
    size += n
  }
  out.push(current)
  return out.map((l, i) => (i === 0 ? l : ` ${l}`)).join('\r\n')
}

/**
 * A calendar file for a scheduled call. METHOD:PUBLISH so it adds cleanly to
 * Google, Outlook and Apple calendars whoever the recipients end up being
 * (REQUEST needs a fixed guest list and routes RSVPs back as email).
 */
export function buildInviteIcs(d: InviteDetails, now: Date = new Date()): string {
  if (!d.start || !d.end) throw new Error('A calendar file needs a start and end time')
  const description = `Join the video call: ${d.url}\n\nIt opens in your browser. Click Join and you'll be let in.`
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Trailhead Holdings//Trailhead OS//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${d.uid}@trailheadholdings.uk`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(d.start)}`,
    `DTEND:${icsDate(d.end)}`,
    `SUMMARY:${icsText(d.title)}`,
    `DESCRIPTION:${icsText(description)}`,
    `LOCATION:${icsText(d.url)}`,
    `URL:${d.url}`,
  ]
  if (d.organizerEmail) {
    const cn = d.organizerName ? `;CN=${icsText(d.organizerName)}` : ''
    lines.push(`ORGANIZER${cn}:mailto:${d.organizerEmail}`)
  }
  lines.push(
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Call starting soon',
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  )
  return lines.map(foldIcsLine).join('\r\n') + '\r\n'
}

/** Ready to drop into the compose sheet's attachments. */
export function inviteIcsAttachment(d: InviteDetails, now?: Date) {
  return {
    filename: 'invite.ics',
    contentType: 'text/calendar; charset=UTF-8; method=PUBLISH',
    dataBase64: Buffer.from(buildInviteIcs(d, now), 'utf8').toString('base64'),
  }
}
