import type { calendar_v3, gmail_v1 } from 'googleapis'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import type { GoogleTokens } from '@/lib/types'
import { buildInviteReply, parseInviteIcs, type ParsedInvite, type RsvpResponse } from '@/lib/calendar/invite-ics'
import { getGmailClient, sendEmail } from './gmail'
import { getCalendarClient, pullEventsFromGoogleCalendar } from './calendar'
import { currentMailboxTokenId, getOwnerToken } from './mailbox'

/**
 * Calendar invites in Mail. The email's text/calendar part says which event it
 * is (UID); Google Calendar normally has already added that event to the
 * mailbox owner's calendar, so an RSVP is a patch of our attendee status there
 * and Google tells the organiser. When the event isn't in Google Calendar (an
 * outside invite the calendar didn't auto-add) we import it and email the
 * organiser an iMIP REPLY ourselves.
 */

export type InviteStatus = RsvpResponse | 'needsAction'

export interface InviteView {
  method: ParsedInvite['method']
  uid: string
  title: string
  start: string | null
  end: string | null
  allDay: boolean
  location: string | null
  organizer: { email: string; name: string | null } | null
  recurring: boolean
  /** Our current answer, from Google Calendar when it has the event. */
  status: InviteStatus
  /** True when the organiser cancelled the meeting (or Google shows it cancelled). */
  cancelled: boolean
  /** Rob is the organiser: nothing to answer. */
  isOrganizer: boolean
  inGoogleCalendar: boolean
  htmlLink: string | null
  meetLink: string | null
}

const CAL_MIME = /^(text\/calendar|application\/ics)/i

function decodeB64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

/** The text/calendar part: inline (body.data) or as an attachment (.ics). */
function findCalendarPart(payload?: gmail_v1.Schema$MessagePart): gmail_v1.Schema$MessagePart | null {
  let inline: gmail_v1.Schema$MessagePart | null = null
  let attached: gmail_v1.Schema$MessagePart | null = null
  function walk(part?: gmail_v1.Schema$MessagePart) {
    if (!part) return
    const isCal = CAL_MIME.test(part.mimeType ?? '') || /\.ics$/i.test(part.filename ?? '')
    if (isCal) {
      if (part.body?.data && !inline) inline = part
      else if (part.body?.attachmentId && !attached) attached = part
    }
    for (const p of part.parts ?? []) walk(p)
  }
  walk(payload)
  return inline ?? attached
}

async function currentToken(): Promise<GoogleTokens | null> {
  const id = currentMailboxTokenId()
  if (id) {
    const { data } = await createServiceClient().from('google_tokens').select('*').eq('id', id).maybeSingle()
    if (data) return data as GoogleTokens
  }
  return getOwnerToken()
}

async function loadIcs(messageId: string): Promise<{ text: string; gmailThreadId: string | null } | null> {
  const gmail = await getGmailClient()
  const { data: msg } = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' })
  const part = findCalendarPart(msg.payload)
  if (!part) return null
  if (part.body?.data) return { text: decodeB64Url(part.body.data), gmailThreadId: msg.threadId ?? null }
  if (part.body?.attachmentId) {
    const res = await gmail.users.messages.attachments.get({ userId: 'me', messageId, id: part.body.attachmentId })
    return { text: decodeB64Url(res.data.data ?? ''), gmailThreadId: msg.threadId ?? null }
  }
  return null
}

/** Google's copy of the invited event, picking the one occurrence when the invite is for one. */
async function findGoogleEvent(
  calendar: calendar_v3.Calendar,
  invite: ParsedInvite
): Promise<calendar_v3.Schema$Event | null> {
  const res = await calendar.events.list({ calendarId: 'primary', iCalUID: invite.uid, showDeleted: true, maxAttendees: 200 })
  const items = res.data.items ?? []
  if (items.length === 0) return null
  if (invite.recurrenceId && invite.start) {
    const target = new Date(invite.start).getTime()
    const occurrence = items.find((e) => {
      const os = e.originalStartTime?.dateTime ?? e.originalStartTime?.date
      return os ? new Date(os).getTime() === target : false
    })
    if (occurrence) return occurrence
  }
  return items.find((e) => !e.recurringEventId) ?? items[0]
}

function selfAttendee(event: calendar_v3.Schema$Event, email: string) {
  const me = email.toLowerCase()
  return (event.attendees ?? []).find((a) => a.self || a.email?.toLowerCase() === me) ?? null
}

function toView(invite: ParsedInvite, event: calendar_v3.Schema$Event | null, email: string): InviteView {
  const me = email.toLowerCase()
  const fromIcs = invite.attendees.find((a) => a.email === me)?.partstat
  const icsStatus: InviteStatus =
    fromIcs === 'ACCEPTED' ? 'accepted' : fromIcs === 'TENTATIVE' ? 'tentative' : fromIcs === 'DECLINED' ? 'declined' : 'needsAction'
  const self = event ? selfAttendee(event, email) : null
  const status = (self?.responseStatus as InviteStatus | undefined) ?? (event ? 'needsAction' : icsStatus)
  const start = event?.start?.dateTime ?? (event?.start?.date ? `${event.start.date}T00:00:00.000Z` : null) ?? invite.start
  const end = event?.end?.dateTime ?? (event?.end?.date ? `${event.end.date}T00:00:00.000Z` : null) ?? invite.end
  const video = event?.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri ?? null
  return {
    method: invite.method,
    uid: invite.uid,
    title: event?.summary || invite.summary || '(No title)',
    start: start ? new Date(start).toISOString() : null,
    end: end ? new Date(end).toISOString() : null,
    allDay: event ? Boolean(event.start?.date) : invite.allDay,
    location: event?.location ?? invite.location,
    organizer: invite.organizer
      ? { email: invite.organizer.email, name: invite.organizer.name }
      : event?.organizer?.email
        ? { email: event.organizer.email, name: event.organizer.displayName ?? null }
        : null,
    recurring: Boolean(invite.rrule || event?.recurrence?.length),
    status: status === 'accepted' || status === 'tentative' || status === 'declined' ? status : 'needsAction',
    cancelled: invite.method === 'CANCEL' || event?.status === 'cancelled',
    isOrganizer: Boolean(event?.organizer?.self) || invite.organizer?.email === me,
    inGoogleCalendar: Boolean(event && event.status !== 'cancelled'),
    htmlLink: event?.htmlLink ?? null,
    meetLink: event?.hangoutLink ?? video,
  }
}

/** The invite in a message, or null when the message carries no calendar event. */
export async function getInvite(messageId: string): Promise<InviteView | null> {
  const loaded = await loadIcs(messageId)
  if (!loaded) return null
  const invite = parseInviteIcs(loaded.text)
  if (!invite) return null
  const token = await currentToken()
  const calendar = await getCalendarClient(token?.id)
  const event = await findGoogleEvent(calendar, invite).catch(() => null)
  return toView(invite, event, token?.email ?? '')
}

function googleTime(iso: string, allDay: boolean): calendar_v3.Schema$EventDateTime {
  return allDay ? { date: iso.slice(0, 10) } : { dateTime: iso }
}

/** Bring the OS calendar in line with Google for the event's window. */
async function refreshOsCalendar(token: GoogleTokens, start: string | null, end: string | null) {
  if (!start) return
  const from = new Date(new Date(start).getTime() - 60 * 60 * 1000).toISOString()
  const to = new Date(new Date(end ?? start).getTime() + 60 * 60 * 1000).toISOString()
  const owner = await getOwnerToken()
  await pullEventsFromGoogleCalendar(token, 'primary', from, to, token.user_id ?? undefined, token.id === owner?.id)
}

export async function respondToInvite(messageId: string, response: RsvpResponse): Promise<InviteView> {
  const loaded = await loadIcs(messageId)
  if (!loaded) throw new InviteError('No calendar invite in this email.', 404)
  const invite = parseInviteIcs(loaded.text)
  if (!invite) throw new InviteError('Could not read the calendar invite.', 422)
  if (invite.method === 'CANCEL') throw new InviteError('This meeting was cancelled.', 409)

  const token = await currentToken()
  if (!token) throw new InviteError('Connect your Google account first (Settings).', 409)
  const calendar = await getCalendarClient(token.id)
  const myEmail = token.email.toLowerCase()

  let event = await findGoogleEvent(calendar, invite)
  if (event?.organizer?.self) throw new InviteError('You organised this meeting.', 409)

  if (event?.id && event.status !== 'cancelled') {
    // Google applies only our own attendee row and sends the organiser our answer.
    const attendees = [...(event.attendees ?? [])]
    const idx = attendees.findIndex((a) => a.self || a.email?.toLowerCase() === myEmail)
    if (idx >= 0) attendees[idx] = { ...attendees[idx], responseStatus: response }
    else attendees.push({ email: token.email, responseStatus: response })
    const res = await calendar.events.patch({
      calendarId: 'primary',
      eventId: event.id,
      sendUpdates: 'all',
      requestBody: { attendees },
    })
    event = res.data
  } else {
    // Not in Google Calendar: add it there, then answer the organiser by email.
    if (!invite.start) throw new InviteError('The invite has no start time.', 422)
    const attendees: calendar_v3.Schema$EventAttendee[] = invite.attendees.map((a) => ({
      email: a.email,
      displayName: a.name ?? undefined,
      responseStatus: a.email === myEmail ? response : undefined,
    }))
    if (!attendees.some((a) => a.email === myEmail)) attendees.push({ email: token.email, responseStatus: response })
    const res = await calendar.events.import({
      calendarId: 'primary',
      requestBody: {
        iCalUID: invite.uid,
        sequence: invite.sequence,
        summary: invite.summary ?? '(No title)',
        description: invite.description ?? undefined,
        location: invite.location ?? undefined,
        start: googleTime(invite.start, invite.allDay),
        end: googleTime(invite.end ?? invite.start, invite.allDay),
        recurrence: invite.rrule && !invite.recurrenceId ? [`RRULE:${invite.rrule}`] : undefined,
        organizer: invite.organizer ? { email: invite.organizer.email, displayName: invite.organizer.name ?? undefined } : undefined,
        attendees,
      },
    })
    event = res.data
    if (invite.organizer) {
      const label = response === 'accepted' ? 'Accepted' : response === 'tentative' ? 'Tentatively accepted' : 'Declined'
      const ics = buildInviteReply(invite, { email: token.email, name: null }, response)
      await sendEmail({
        to: invite.organizer.email,
        subject: `${label}: ${invite.summary ?? 'Meeting'}`,
        body: `<p>${token.email} has ${label.toLowerCase()} this invitation.</p>`,
        attachments: [{ filename: 'reply.ics', contentType: 'text/calendar; charset=utf-8; method=REPLY', dataBase64: Buffer.from(ics).toString('base64') }],
      })
    }
  }

  const view = toView(invite, event, token.email)
  // The answer stands in Google either way; a failed OS refresh catches up on the next calendar sync.
  await refreshOsCalendar(token, view.start, view.end).catch((err) => {
    console.error('[invite] OS calendar refresh failed:', err instanceof Error ? err.message : err)
  })
  return view
}

export class InviteError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}
