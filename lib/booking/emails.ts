// Emails to the person who booked: confirmed, moved, cancelled, and reminders.
// The text builders are pure (tested); send* posts through Resend.

import { BRAND, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { buildInviteIcs, formatCallWhen } from '@/lib/calls/invite'
import { LOCATION_LABEL, type Booking, type BookingLocation } from './service'

export type GuestEmailKind = 'confirmed' | 'moved' | 'cancelled' | 'reminder_24h' | 'reminder_1h'

export interface GuestEmailInput {
  kind: GuestEmailKind
  hostName: string
  booking: Pick<Booking, 'id' | 'type_name' | 'guest_name' | 'start_at' | 'end_at' | 'location' | 'join_url' | 'guest_phone' | 'cancel_reason'>
  locationDetail?: string | null
  manageUrl: string | null
  /** Google already sent its own invite, so no calendar file from us. */
  googleInviteSent: boolean
}

function whereLine(location: BookingLocation, joinUrl: string | null, phone: string | null, detail: string | null | undefined, host: string): string {
  if (location === 'phone') return `${host} will call you${phone ? ` on ${phone}` : ''}.`
  if (location === 'in_person') return detail ? `In person: ${detail}` : 'In person (details to follow).'
  if (joinUrl) return `${LOCATION_LABEL[location]}: ${joinUrl}`
  return `${LOCATION_LABEL[location]}. The link is in the calendar invite.`
}

export function guestEmail(input: GuestEmailInput): { subject: string; lines: string[]; ics: string | null } {
  const b = input.booking
  const when = formatCallWhen(new Date(b.start_at), new Date(b.end_at))
  const first = b.guest_name.trim().split(/\s+/)[0] || 'there'
  const where = whereLine(b.location, b.join_url, b.guest_phone, input.locationDetail, input.hostName)
  const title = `${b.type_name} with ${input.hostName}`
  let subject: string
  const lines: string[] = [`Hi ${first},`]
  switch (input.kind) {
    case 'confirmed':
      subject = `Confirmed: ${title}, ${when}`
      lines.push(`You're booked in for ${b.type_name.toLowerCase()} with ${input.hostName} on ${when}.`, where)
      lines.push(input.googleInviteSent ? 'A calendar invite is on its way from Google.' : 'The calendar file is attached.')
      break
    case 'moved':
      subject = `Moved: ${title}, now ${when}`
      lines.push(`Your ${b.type_name.toLowerCase()} with ${input.hostName} is now on ${when}.`, where)
      if (!input.googleInviteSent) lines.push('The updated calendar file is attached.')
      break
    case 'cancelled':
      subject = `Cancelled: ${title}, ${when}`
      lines.push(`Your ${b.type_name.toLowerCase()} with ${input.hostName} on ${when} is cancelled.`)
      if (b.cancel_reason) lines.push(`Reason: ${b.cancel_reason}`)
      break
    case 'reminder_24h':
      subject = `Tomorrow: ${title}, ${when}`
      lines.push(`A reminder that you're booked in with ${input.hostName} on ${when}.`, where)
      break
    case 'reminder_1h':
      subject = `In an hour: ${title}`
      lines.push(`You're on with ${input.hostName} at ${when.split(', ').slice(-1)[0]}.`, where)
      break
  }
  if (input.manageUrl && input.kind !== 'cancelled') lines.push(`Need to change it? Reschedule or cancel here: ${input.manageUrl}`)

  const wantsIcs = !input.googleInviteSent && (input.kind === 'confirmed' || input.kind === 'moved')
  const ics = wantsIcs
    ? buildInviteIcs({ uid: b.id, title, url: b.join_url ?? input.manageUrl ?? '', start: new Date(b.start_at), end: new Date(b.end_at) })
    : null
  return { subject, lines, ics }
}

const URL_RE = /(https?:\/\/[^\s]+)/g

export async function sendGuestEmail(to: string, input: GuestEmailInput, replyTo?: string | null): Promise<boolean> {
  if (!resend) return false
  const { subject, lines, ics } = guestEmail(input)
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;max-width:560px;color:${BRAND.body}">
${lines
  .map((l) => `<p style="margin:0 0 12px">${escapeHtml(l).replace(URL_RE, (u) => `<a href="${u}" style="color:${BRAND.blueInk}">${u}</a>`)}</p>`)
  .join('\n')}
<p style="margin:20px 0 0;color:${BRAND.slate};font-size:13px">${escapeHtml(input.hostName)}, Trailhead Holdings</p>
</div>`
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    replyTo: replyTo || undefined,
    subject,
    html,
    text: lines.join('\n\n'),
    attachments: ics ? [{ filename: 'invite.ics', content: Buffer.from(ics, 'utf8').toString('base64') }] : undefined,
  })
  if (error) console.error('[booking] email failed', input.kind, error)
  return !error
}
