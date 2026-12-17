import { describe, expect, it } from 'vitest'
import { buildInviteReply, parseInviteIcs } from './invite-ics'

const GOOGLE = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/London',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0000',
  'DTSTART:19701025T020000',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Europe/London:20261218T100000',
  'DTEND;TZID=Europe/London:20261218T103000',
  'DTSTAMP:20261217T120000Z',
  'ORGANIZER;CN=Jane Smith:mailto:Jane@Example.com',
  'UID:abc123@google.com',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=',
  ' TRUE;CN=rob@trailheadholdings.uk;X-NUM-GUESTS=0:mailto:rob@trailheadholdings.uk',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Jane Smith:mailto:jane@example.com',
  'SEQUENCE:2',
  'SUMMARY:Pricing review\\, Q1',
  'LOCATION:https://meet.google.com/abc-defg-hij',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'DESCRIPTION:This is an event reminder',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

describe('parseInviteIcs', () => {
  it('reads a Google Calendar invite', () => {
    const inv = parseInviteIcs(GOOGLE)!
    expect(inv.method).toBe('REQUEST')
    expect(inv.uid).toBe('abc123@google.com')
    expect(inv.sequence).toBe(2)
    expect(inv.summary).toBe('Pricing review, Q1')
    expect(inv.description).toBeNull() // VALARM's DESCRIPTION is not the event's
    expect(inv.start).toBe('2026-12-18T10:00:00.000Z')
    expect(inv.end).toBe('2026-12-18T10:30:00.000Z')
    expect(inv.allDay).toBe(false)
    expect(inv.organizer).toEqual({ email: 'jane@example.com', name: 'Jane Smith', partstat: null })
    expect(inv.attendees.map((a) => [a.email, a.partstat])).toEqual([
      ['rob@trailheadholdings.uk', 'NEEDS-ACTION'],
      ['jane@example.com', 'ACCEPTED'],
    ])
  })

  it('reads an all-day cancellation', () => {
    const inv = parseInviteIcs(
      'BEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nUID:x1\nDTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270106\nSUMMARY:Offsite\nEND:VEVENT\nEND:VCALENDAR'
    )!
    expect(inv.method).toBe('CANCEL')
    expect(inv.allDay).toBe(true)
  })

  it('returns null without an event', () => {
    expect(parseInviteIcs('BEGIN:VCALENDAR\nEND:VCALENDAR')).toBeNull()
  })
})

describe('buildInviteReply', () => {
  it('writes a REPLY with our PARTSTAT', () => {
    const inv = parseInviteIcs(GOOGLE)!
    const out = buildInviteReply(inv, { email: 'rob@trailheadholdings.uk' }, 'tentative', new Date('2026-12-17T12:00:00Z'))
    expect(out).toContain('METHOD:REPLY')
    expect(out).toContain('UID:abc123@google.com')
    expect(out).toContain('SEQUENCE:2')
    expect(out).toContain('DTSTART:20261218T100000Z')
    expect(out).toContain('ATTENDEE;PARTSTAT=TENTATIVE:mailto:rob@trailheadholdings.uk')
    expect(parseInviteIcs(out)?.method).toBe('REPLY')
  })
})
