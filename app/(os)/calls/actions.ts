'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createCallRoom, finaliseCallRoom, joinCallRoom, type JoinDetails, type NewCallInput } from '@/lib/calls/rooms'
import { dailyConfigured } from '@/lib/calls/daily'
import { inviteBodyHtml, inviteIcsAttachment, inviteSubject } from '@/lib/calls/invite'
import { createCalendarEvent } from '@/lib/db/calendar-events'
import { pushEventToGoogle } from '@/lib/google/calendar'
import type { CalendarEvent } from '@/lib/types'

type Result<T> = { error: string } | ({ error?: undefined } & T)

async function signedIn(): Promise<{ supabase: SupabaseClient; name: string; userId: string; email: string | null } | null> {
  const supabase = (await createClient()) as unknown as SupabaseClient
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase.from('profiles').select('display_name').eq('id', user.id).maybeSingle()
  const name = (profile?.display_name as string | null) || user.email?.split('@')[0] || 'Host'
  return { supabase, name, userId: user.id, email: user.email ?? null }
}

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

/** Make a room and hand back what the call dock needs to join it straight away. */
export async function startCall(input: NewCallInput): Promise<Result<{ call: JoinDetails }>> {
  if (!dailyConfigured()) return { error: 'Video calls are not set up yet. Add DAILY_API_KEY in Vercel.' }
  const me = await signedIn()
  if (!me) return { error: 'Not signed in' }
  try {
    const room = await createCallRoom(me.supabase, input)
    const call = await joinCallRoom(me.supabase, room.id, me.name)
    if (input.calendarEventId) revalidatePath('/calendar')
    return { call }
  } catch (error) {
    return { error: message(error, 'Could not start the call') }
  }
}

/** Make a room for a calendar event without joining it (for the invite). */
export async function addCallToEvent(calendarEventId: string): Promise<Result<{ url: string; id: string }>> {
  if (!dailyConfigured()) return { error: 'Video calls are not set up yet. Add DAILY_API_KEY in Vercel.' }
  const me = await signedIn()
  if (!me) return { error: 'Not signed in' }
  try {
    const room = await createCallRoom(me.supabase, { calendarEventId })
    // Put the link in the Google invite too (best effort).
    const { data: event } = await me.supabase.from('calendar_events').select('*').eq('id', calendarEventId).maybeSingle()
    const { data: synced } = await me.supabase.from('gcal_sync').select('id').eq('calendar_event_id', calendarEventId).maybeSingle()
    if (event && synced && !(event as CalendarEvent).read_only) {
      await pushEventToGoogle(event as CalendarEvent).catch(() => {})
    }
    revalidatePath('/calendar')
    return { url: room.url, id: room.id }
  } catch (error) {
    return { error: message(error, 'Could not add a call') }
  }
}

export async function joinCall(roomId: string): Promise<Result<{ call: JoinDetails }>> {
  if (!dailyConfigured()) return { error: 'Video calls are not set up yet. Add DAILY_API_KEY in Vercel.' }
  const me = await signedIn()
  if (!me) return { error: 'Not signed in' }
  try {
    return { call: await joinCallRoom(me.supabase, roomId, me.name) }
  } catch (error) {
    return { error: message(error, 'Could not join the call') }
  }
}

/** Called when the host leaves. Logs the call to Meetings if it is over. */
export async function leaveCall(roomId: string): Promise<Result<{ outcome: string }>> {
  const me = await signedIn()
  if (!me) return { error: 'Not signed in' }
  const { data } = await me.supabase.from('call_rooms').select('id').eq('id', roomId).maybeSingle()
  if (!data) return { error: 'Call not found' }
  try {
    // Daily can take a few seconds to mark the session over.
    await new Promise((r) => setTimeout(r, 4000))
    const outcome = await finaliseCallRoom(roomId)
    revalidatePath('/crm/meetings')
    return { outcome }
  } catch (error) {
    return { error: message(error, 'Could not log the call') }
  }
}

export interface CallInviteInput {
  title: string
  /** ISO start. Leave out for a call happening now. */
  startAt?: string | null
  durationMinutes?: number
  contactId?: string | null
  accountId?: string | null
  /** First name for the greeting. */
  greetingName?: string | null
}

export interface CallInviteDraft {
  roomId: string
  url: string
  subject: string
  bodyHtml: string
  attachments: Array<{ filename: string; contentType: string; dataBase64: string }>
  calendarEventId: string | null
}

/**
 * Make the call room for an invite and hand back the email for the compose
 * sheet. A scheduled call also goes in the calendar (and Google Calendar) with
 * the join button, and the email carries a calendar file.
 */
export async function prepareCallInvite(input: CallInviteInput): Promise<Result<{ draft: CallInviteDraft }>> {
  if (!dailyConfigured()) return { error: 'Video calls are not set up yet. Add DAILY_API_KEY in Vercel.' }
  const me = await signedIn()
  if (!me) return { error: 'Not signed in' }
  const title = input.title.trim().slice(0, 200) || 'Video call'
  const minutes = Math.min(Math.max(Math.round(input.durationMinutes ?? 30), 5), 480)

  let start: Date | null = null
  if (input.startAt) {
    start = new Date(input.startAt)
    if (Number.isNaN(start.getTime())) return { error: 'Pick a valid date and time' }
    if (start.getTime() < Date.now() - 15 * 60 * 1000) return { error: 'That time has already passed' }
  }
  const end = start ? new Date(start.getTime() + minutes * 60 * 1000) : null

  try {
    let calendarEventId: string | null = null
    if (start && end) {
      const event = await createCalendarEvent(
        {
          title,
          description: null,
          start_at: start.toISOString(),
          end_at: end.toISOString(),
          all_day: false,
          user_id: me.userId,
          contact_id: input.contactId ?? null,
        },
        me.supabase
      )
      calendarEventId = event.id
    }

    const room = await createCallRoom(me.supabase, {
      title,
      calendarEventId,
      contactId: input.contactId ?? null,
      accountId: input.accountId ?? null,
    })

    if (calendarEventId) {
      // Put it in Rob's Google Calendar too, with the link as the location (best effort).
      const { data: event } = await me.supabase.from('calendar_events').select('*').eq('id', calendarEventId).maybeSingle()
      const { data: tokens } = await me.supabase.from('google_tokens').select('id').limit(1)
      if (event && tokens?.length) await pushEventToGoogle(event as CalendarEvent).catch(() => {})
      revalidatePath('/calendar')
    }

    const details = {
      uid: room.id,
      title,
      url: room.url,
      start,
      end,
      organizerEmail: me.email,
      organizerName: me.name,
      greetingName: input.greetingName ?? null,
    }
    return {
      draft: {
        roomId: room.id,
        url: room.url,
        subject: inviteSubject(details),
        bodyHtml: inviteBodyHtml(details),
        attachments: start ? [inviteIcsAttachment(details)] : [],
        calendarEventId,
      },
    }
  } catch (error) {
    return { error: message(error, 'Could not make the call link') }
  }
}
