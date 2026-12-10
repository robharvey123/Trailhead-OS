import { describe, expect, it } from 'vitest'
import { buildInviteIcs, foldIcsLine, formatCallWhen, icsText, inviteBodyHtml, inviteIcsAttachment, inviteSubject } from './invite'

const start = new Date('2026-12-11T14:00:00Z')
const end = new Date('2026-12-11T14:30:00Z')
const base = { uid: 'room-1', title: 'Call with Sarah, Bright Fire', url: 'https://trailhead.daily.co/abc', start, end, organizerEmail: 'rob@trailheadholdings.uk', organizerName: 'Rob Harvey', greetingName: 'Sarah' }

describe('call invite email', () => {
  it('formats the time in UK time', () => {
    expect(formatCallWhen(start, end)).toBe('Fri 11 Dec, 14:00 to 14:30 (UK time)')
    // BST: 10:00 UTC in June is 11:00 in London
    expect(formatCallWhen(new Date('2026-06-10T10:00:00Z'), new Date('2026-06-10T10:30:00Z'))).toContain('11:00 to 11:30')
  })

  it('subject says when for a scheduled call, and just the link for now', () => {
    expect(inviteSubject(base)).toBe('Invitation: Call with Sarah, Bright Fire, Fri 11 Dec 14:00')
    expect(inviteSubject({ ...base, start: null, end: null })).toBe('Video call link: Call with Sarah, Bright Fire')
  })

  it('body greets, links and escapes', () => {
    const html = inviteBodyHtml({ ...base, greetingName: '<b>Sam</b>' })
    expect(html).toContain('Hi &lt;b&gt;Sam&lt;/b&gt;,')
    expect(html).toContain('href="https://trailhead.daily.co/abc"')
    expect(html).toContain('calendar invite is attached')
    expect(inviteBodyHtml({ ...base, start: null, end: null, greetingName: null })).toContain("I'm on the call now")
  })
})

describe('calendar file', () => {
  it('builds a valid VEVENT with UTC times, link and CRLF endings', () => {
    const ics = buildInviteIcs(base, new Date('2026-12-10T21:00:00Z'))
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('METHOD:PUBLISH')
    expect(ics).toContain('UID:room-1@trailheadholdings.uk')
    expect(ics).toContain('DTSTART:20261211T140000Z')
    expect(ics).toContain('DTEND:20261211T143000Z')
    expect(ics).toContain('DTSTAMP:20261210T210000Z')
    expect(ics).toContain('SUMMARY:Call with Sarah\\, Bright Fire')
    expect(ics).toContain('ORGANIZER;CN=Rob Harvey:mailto:rob@trailheadholdings.uk')
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75)
  })

  it('refuses a call with no time', () => {
    expect(() => buildInviteIcs({ ...base, start: null, end: null })).toThrow()
  })

  it('escapes and folds text', () => {
    expect(icsText('a;b,c\\d\ne')).toBe('a\\;b\\,c\\\\d\\ne')
    const folded = foldIcsLine('DESCRIPTION:' + 'é'.repeat(60))
    const parts = folded.split('\r\n')
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true)
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe('DESCRIPTION:' + 'é'.repeat(60))
  })

  it('attachment is base64 text/calendar', () => {
    const a = inviteIcsAttachment(base)
    expect(a.filename).toBe('invite.ics')
    expect(a.contentType).toContain('text/calendar')
    expect(Buffer.from(a.dataBase64, 'base64').toString('utf8')).toContain('BEGIN:VEVENT')
  })
})
