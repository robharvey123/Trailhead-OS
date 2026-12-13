// Booking, moving and cancelling, plus guest reminders. Server only, service
// role (the guest has no session). Each step after the booking row is saved is
// best effort: a Google or email hiccup never loses the booking.

import { supabaseService } from '@/lib/supabase/service'
import type { CalendarEvent } from '@/lib/types'
import { appOrigin } from '@/lib/site'
import { pushToUser } from '@/lib/push/server'
import { formatCallWhen } from '@/lib/calls/invite'
import { sendGuestEmail, type GuestEmailKind } from './emails'
import { bookingByToken, hashToken, newToken, slotIsFree, type Booking, type BookingType } from './service'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Most upcoming bookings one email address can hold, to stop someone filling the diary. */
const MAX_OPEN_PER_EMAIL = 3

export interface GuestInput {
  name: string
  email: string
  phone?: string | null
  company?: string | null
  answers: { label: string; answer: string }[]
}

async function hostOf(userId: string): Promise<{ name: string; email: string | null }> {
  const [{ data: page }, { data: profile }, { data: auth }] = await Promise.all([
    supabaseService.from('booking_pages').select('display_name').eq('user_id', userId).maybeSingle(),
    supabaseService.from('profiles').select('display_name').eq('id', userId).maybeSingle(),
    supabaseService.auth.admin.getUserById(userId),
  ])
  const name = (page?.display_name as string | null) || (profile?.display_name as string | null) || 'Trailhead'
  return { name, email: auth.user?.email ?? null }
}

function manageUrl(token: string): string {
  return `${appOrigin()}/book/manage/${token}`
}

/** Find the guest in the CRM by email, or add them as a lead. */
async function contactFor(guest: GuestInput): Promise<string | null> {
  const email = guest.email.trim().toLowerCase()
  const { data: found } = await supabaseService.from('contacts').select('id, phone, company').ilike('email', email).limit(1).maybeSingle()
  if (found) {
    const patch: Record<string, string> = {}
    if (!found.phone && guest.phone) patch.phone = guest.phone
    if (!found.company && guest.company) patch.company = guest.company
    if (Object.keys(patch).length) await supabaseService.from('contacts').update(patch).eq('id', found.id)
    return found.id as string
  }
  const { data: created, error } = await supabaseService
    .from('contacts')
    .insert({
      name: guest.name.trim(),
      email,
      phone: guest.phone || null,
      company: guest.company || null,
      status: 'lead',
      channel: 'Booking page',
      tags: ['booking'],
    })
    .select('id')
    .single()
  if (error) {
    console.error('[booking] contact insert failed', error.message)
    return null
  }
  return created.id as string
}

async function logTouchpoint(contactId: string | null, subject: string, body: string | null) {
  if (!contactId) return
  const { error } = await supabaseService.from('touchpoints').insert({
    contact_id: contactId,
    type: 'meeting',
    subject: subject.slice(0, 300),
    body,
    occurred_at: new Date().toISOString(),
  })
  if (error) console.error('[booking] touchpoint failed', error.message)
}

async function tellOwner(userId: string, title: string, body: string, link: string) {
  const { data: member } = await supabaseService.from('workspace_members').select('workspace_id').eq('user_id', userId).limit(1).maybeSingle()
  await Promise.allSettled([
    pushToUser(userId, { title, body: body.slice(0, 180), url: link, tag: `booking:${title}`, category: 'push_bookings' }),
    member?.workspace_id
      ? supabaseService.from('notifications').insert({ workspace_id: member.workspace_id, user_id: userId, type: 'system', title, body, link })
      : Promise.resolve(),
  ])
}

function eventDescription(type: Pick<BookingType, 'name'>, guest: GuestInput): string {
  const lines = [
    `Booked through the booking page: ${type.name}`,
    `${guest.name}${guest.company ? `, ${guest.company}` : ''}`,
    guest.email,
    guest.phone || null,
    ...guest.answers.filter((a) => a.answer.trim()).map((a) => `${a.label}\n${a.answer}`),
  ].filter(Boolean)
  return lines.join('\n\n')
}

/** Push the calendar event to Google with the guest invited (and a Meet if wanted). */
async function pushToGoogle(event: CalendarEvent, guestEmail: string, addMeet: boolean): Promise<{ ok: boolean; meetLink: string | null }> {
  try {
    const { pushEventToGoogle } = await import('@/lib/google/calendar')
    const res = await pushEventToGoogle(event, { attendees: [guestEmail], addMeet })
    return { ok: true, meetLink: res.meetLink }
  } catch (err) {
    console.error('[booking] Google push failed', err)
    return { ok: false, meetLink: null }
  }
}

async function deleteFromGoogle(calendarEventId: string) {
  try {
    const { data: sync } = await supabaseService.from('gcal_sync').select('gcal_event_id').eq('calendar_event_id', calendarEventId).maybeSingle()
    if (!sync?.gcal_event_id) return
    const { getCalendarClient } = await import('@/lib/google/calendar')
    const calendar = await getCalendarClient()
    // sendUpdates so the guest's copy goes too.
    await calendar.events.delete({ calendarId: 'primary', eventId: sync.gcal_event_id as string, sendUpdates: 'all' })
    await supabaseService.from('gcal_sync').delete().eq('calendar_event_id', calendarEventId)
  } catch (err) {
    console.error('[booking] Google delete failed', err)
  }
}

async function emailGuest(kind: GuestEmailKind, booking: Booking, type: Pick<BookingType, 'location_detail'> | null, token: string | null, googleInviteSent: boolean) {
  const host = await hostOf(booking.user_id)
  await sendGuestEmail(
    booking.guest_email,
    {
      kind,
      hostName: host.name,
      booking,
      locationDetail: type?.location_detail ?? null,
      manageUrl: token ? manageUrl(token) : null,
      googleInviteSent,
    },
    host.email
  ).catch((err) => console.error('[booking] email failed', err))
}

// ── Book ─────────────────────────────────────────────────────────────────────

export function validateGuest(guest: GuestInput, type: BookingType): string | null {
  if (!guest.name.trim() || guest.name.length > 120) return 'Add your name'
  if (!EMAIL_RE.test(guest.email.trim()) || guest.email.length > 200) return 'Add a valid email address'
  if (type.location === 'phone' && !(guest.phone ?? '').replace(/[^\d+]/g, '').match(/^\+?\d{9,15}$/)) return 'Add a phone number to call you on'
  for (const q of type.questions) {
    const a = guest.answers.find((x) => x.label === q.label)?.answer ?? ''
    if (q.required && !a.trim()) return `Answer: ${q.label}`
  }
  return null
}

export async function createBooking(type: BookingType, startIso: string, guest: GuestInput, now: Date = new Date()): Promise<{ error?: string; token?: string; booking?: Booking }> {
  const invalid = validateGuest(guest, type)
  if (invalid) return { error: invalid }
  const email = guest.email.trim().toLowerCase()

  const { count } = await supabaseService
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', type.user_id)
    .eq('status', 'confirmed')
    .ilike('guest_email', email)
    .gt('start_at', now.toISOString())
  if ((count ?? 0) >= MAX_OPEN_PER_EMAIL) return { error: 'You already have a few calls booked. Reschedule one of those instead.' }

  if (!(await slotIsFree(type, startIso, now))) return { error: 'That time has just gone. Pick another.' }
  const start = new Date(startIso)
  const end = new Date(start.getTime() + type.minutes * 60_000)

  const contactId = await contactFor(guest)
  const token = newToken()
  const title = `${type.name}: ${guest.name.trim()}${guest.company ? ` (${guest.company.trim()})` : ''}`

  const { data: event, error: eventError } = await supabaseService
    .from('calendar_events')
    .insert({
      user_id: type.user_id,
      title: title.slice(0, 200),
      description: eventDescription(type, guest),
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      all_day: false,
      contact_id: contactId,
      location: type.location === 'phone' ? `Phone: ${guest.phone}` : type.location === 'in_person' ? type.location_detail : null,
      source: 'manual',
    })
    .select('*')
    .single()
  if (eventError || !event) return { error: 'Could not book that time. Try again.' }

  const { data: booking, error } = await supabaseService
    .from('bookings')
    .insert({
      user_id: type.user_id,
      type_id: type.id,
      type_name: type.name,
      guest_name: guest.name.trim(),
      guest_email: email,
      guest_phone: guest.phone?.trim() || null,
      guest_company: guest.company?.trim() || null,
      answers: guest.answers.filter((a) => a.answer.trim()).map((a) => ({ label: a.label, answer: a.answer.trim().slice(0, 2000) })),
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      location: type.location,
      calendar_event_id: event.id,
      contact_id: contactId,
      token_hash: hashToken(token),
    })
    .select('*')
    .single()
  if (error || !booking) {
    await supabaseService.from('calendar_events').delete().eq('id', event.id)
    return { error: 'Could not book that time. Try again.' }
  }
  let saved = booking as Booking

  // Where the call happens.
  let joinUrl: string | null = null
  if (type.location === 'trailhead_call') {
    try {
      const { createCallRoom } = await import('@/lib/calls/rooms')
      const room = await createCallRoom(supabaseService as never, { calendarEventId: event.id as string, contactId, title })
      joinUrl = room.url
    } catch (err) {
      console.error('[booking] call room failed', err)
    }
  }
  const { data: fresh } = await supabaseService.from('calendar_events').select('*').eq('id', event.id).single()
  const google = await pushToGoogle((fresh ?? event) as CalendarEvent, email, type.location === 'google_meet')
  if (google.meetLink) {
    joinUrl = google.meetLink
    await supabaseService.from('calendar_events').update({ meet_link: google.meetLink }).eq('id', event.id)
  }
  if (joinUrl) {
    await supabaseService.from('bookings').update({ join_url: joinUrl }).eq('id', saved.id)
    saved = { ...saved, join_url: joinUrl }
  }

  const when = formatCallWhen(start, end)
  await Promise.allSettled([
    emailGuest('confirmed', saved, type, token, google.ok),
    logTouchpoint(contactId, `Booked ${type.name} for ${when}`, saved.answers.map((a) => `${a.label}: ${a.answer}`).join('\n') || null),
    tellOwner(type.user_id, `New booking: ${type.name}`, `${saved.guest_name}${saved.guest_company ? `, ${saved.guest_company}` : ''}. ${when}`, contactId ? `/crm/contacts/${contactId}` : '/settings/booking'),
  ])
  return { token, booking: saved }
}

// ── Move and cancel ──────────────────────────────────────────────────────────

export async function rescheduleBooking(token: string, startIso: string, now: Date = new Date()): Promise<{ error?: string; booking?: Booking }> {
  const booking = await bookingByToken(token)
  if (!booking || booking.status !== 'confirmed') return { error: 'That booking has been cancelled or has gone.' }
  if (new Date(booking.start_at) <= now) return { error: 'That call has already started.' }
  const { data: typeRow } = booking.type_id ? await supabaseService.from('booking_types').select('*').eq('id', booking.type_id).maybeSingle() : { data: null }
  if (!typeRow) return { error: 'That kind of call is no longer offered. Cancel and book again.' }
  const type = typeRow as BookingType
  if (!(await slotIsFree(type, startIso, now, booking.calendar_event_id))) return { error: 'That time has just gone. Pick another.' }

  const start = new Date(startIso)
  const end = new Date(start.getTime() + type.minutes * 60_000)
  const { data: updated, error } = await supabaseService
    .from('bookings')
    .update({ start_at: start.toISOString(), end_at: end.toISOString(), rescheduled_from: booking.start_at, reminded_24h_at: null, reminded_1h_at: null })
    .eq('id', booking.id)
    .select('*')
    .single()
  if (error || !updated) return { error: 'Could not move it. Try again.' }

  let googleOk = false
  if (booking.calendar_event_id) {
    const { data: event } = await supabaseService
      .from('calendar_events')
      .update({ start_at: start.toISOString(), end_at: end.toISOString(), updated_at: new Date().toISOString() })
      .eq('id', booking.calendar_event_id)
      .select('*')
      .single()
    if (event) googleOk = (await pushToGoogle(event as CalendarEvent, booking.guest_email, false)).ok
  }
  const when = formatCallWhen(start, end)
  await Promise.allSettled([
    emailGuest('moved', updated as Booking, type, token, googleOk),
    logTouchpoint(booking.contact_id, `Moved ${booking.type_name} to ${when}`, null),
    tellOwner(booking.user_id, `Booking moved: ${booking.type_name}`, `${booking.guest_name}. Now ${when}`, booking.contact_id ? `/crm/contacts/${booking.contact_id}` : '/settings/booking'),
  ])
  return { booking: updated as Booking }
}

export async function cancelBooking(booking: Booking, by: 'guest' | 'owner', reason: string | null, token: string | null): Promise<{ error?: string }> {
  if (booking.status !== 'confirmed') return {}
  const { data: updated, error } = await supabaseService
    .from('bookings')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: by, cancel_reason: reason?.trim().slice(0, 500) || null })
    .eq('id', booking.id)
    .eq('status', 'confirmed')
    .select('*')
    .maybeSingle()
  if (error) return { error: error.message }
  if (!updated) return {}
  if (booking.calendar_event_id) {
    await deleteFromGoogle(booking.calendar_event_id)
    await supabaseService.from('calendar_events').delete().eq('id', booking.calendar_event_id)
  }
  const when = formatCallWhen(new Date(booking.start_at), new Date(booking.end_at))
  await Promise.allSettled([
    emailGuest('cancelled', updated as Booking, null, token, false),
    logTouchpoint(booking.contact_id, `Cancelled ${booking.type_name} (${when})${by === 'guest' ? ' by them' : ''}`, reason),
    by === 'guest'
      ? tellOwner(booking.user_id, `Booking cancelled: ${booking.type_name}`, `${booking.guest_name}. Was ${when}${reason ? `. ${reason}` : ''}`, booking.contact_id ? `/crm/contacts/${booking.contact_id}` : '/settings/booking')
      : Promise.resolve(),
  ])
  return {}
}

export async function cancelByToken(token: string, reason: string | null): Promise<{ error?: string }> {
  const booking = await bookingByToken(token)
  if (!booking) return { error: 'That booking could not be found.' }
  return cancelBooking(booking, 'guest', reason, token)
}

// ── Reminders ────────────────────────────────────────────────────────────────

/** 24 hours and 1 hour before. A booking made inside a window skips that reminder. */
export async function sendBookingReminders(now: Date = new Date()): Promise<{ sent: number }> {
  let sent = 0
  const windows: { col: 'reminded_24h_at' | 'reminded_1h_at'; kind: GuestEmailKind; ahead: number; lead: number }[] = [
    { col: 'reminded_24h_at', kind: 'reminder_24h', ahead: 24 * 60, lead: 20 * 60 },
    { col: 'reminded_1h_at', kind: 'reminder_1h', ahead: 75, lead: 30 },
  ]
  for (const w of windows) {
    const { data } = await supabaseService
      .from('bookings')
      .select('*')
      .eq('status', 'confirmed')
      .is(w.col, null)
      .gt('start_at', now.toISOString())
      .lte('start_at', new Date(now.getTime() + w.ahead * 60_000).toISOString())
      .limit(50)
    for (const b of (data ?? []) as Booking[]) {
      const { data: claimed } = await supabaseService.from('bookings').update({ [w.col]: now.toISOString() }).eq('id', b.id).is(w.col, null).select('id')
      if (!claimed?.length) continue
      // Booked inside the window (say, this morning for this afternoon): the confirmation was enough.
      const bookedAhead = (new Date(b.start_at).getTime() - new Date(b.created_at).getTime()) / 60_000
      if (bookedAhead < w.lead) continue
      const { data: type } = b.type_id ? await supabaseService.from('booking_types').select('location_detail').eq('id', b.type_id).maybeSingle() : { data: null }
      await emailGuest(w.kind, b, (type as Pick<BookingType, 'location_detail'> | null) ?? null, null, true)
      sent++
    }
  }
  return { sent }
}
