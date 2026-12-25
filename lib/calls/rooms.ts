// Trailhead call rooms: create, join and log to Meetings when they end.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseService } from '@/lib/supabase/service'
import { autoFileMeeting, type MeetingRow } from '@/lib/meetings/notes-ingest'
import { createDailyRoom, createOwnerToken, listRoomSessions } from './daily'
import { roomExpiry, summariseSessions } from './sessions'

export const TRAILHEAD_CALL_SOURCE = 'trailhead_call'

export interface CallRoom {
  id: string
  daily_room_name: string
  url: string
  title: string
  calendar_event_id: string | null
  contact_id: string | null
  account_id: string | null
  engagement_id: string | null
  project_id: string | null
  meeting_id: string | null
  created_by: string | null
  expires_at: string
  ended_at: string | null
  created_at: string
}

export interface NewCallInput {
  title?: string | null
  calendarEventId?: string | null
  contactId?: string | null
  accountId?: string | null
  engagementId?: string | null
  projectId?: string | null
}

/**
 * Make a room. Runs as the signed-in user, so RLS decides who may. A room for
 * a calendar event is reused, and the event gets the room's link as its
 * location so the invite carries it.
 */
export async function createCallRoom(supabase: SupabaseClient, input: NewCallInput): Promise<CallRoom> {
  let title = input.title?.trim() || 'Call'
  let scheduledEnd: Date | null = null
  let contactId = input.contactId ?? null

  if (input.calendarEventId) {
    const { data: existing } = await supabase
      .from('call_rooms')
      .select('*')
      .eq('calendar_event_id', input.calendarEventId)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (existing) return existing as CallRoom

    const { data: event } = await supabase
      .from('calendar_events')
      .select('title, end_at, contact_id')
      .eq('id', input.calendarEventId)
      .maybeSingle()
    if (!event) throw new Error('Calendar event not found')
    title = input.title?.trim() || (event.title as string) || title
    scheduledEnd = new Date(event.end_at as string)
    contactId ??= (event.contact_id as string | null) ?? null
  } else if (!input.title && contactId) {
    const { data: contact } = await supabase.from('contacts').select('name').eq('id', contactId).maybeSingle()
    if (contact?.name) title = `Call with ${contact.name}`
  } else if (!input.title && input.accountId) {
    const { data: account } = await supabase.from('accounts').select('name').eq('id', input.accountId).maybeSingle()
    if (account?.name) title = `Call with ${account.name}`
  }

  const expiresAt = roomExpiry(new Date(), scheduledEnd)
  const room = await createDailyRoom(expiresAt)

  const { data, error } = await supabase
    .from('call_rooms')
    .insert({
      daily_room_name: room.name,
      url: room.url,
      title: title.slice(0, 200),
      calendar_event_id: input.calendarEventId ?? null,
      contact_id: contactId,
      account_id: input.accountId ?? null,
      engagement_id: input.engagementId ?? null,
      project_id: input.projectId ?? null,
      expires_at: expiresAt.toISOString(),
    })
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  const created = data as CallRoom

  if (input.calendarEventId) {
    await supabase
      .from('calendar_events')
      .update({ call_room_id: created.id, location: room.url })
      .eq('id', input.calendarEventId)
  }
  return created
}

export interface JoinDetails {
  id: string
  title: string
  url: string
  token: string
}

/** An owner token for the signed-in user. RLS decides whether they can see the room. */
export async function joinCallRoom(supabase: SupabaseClient, roomId: string, userName: string): Promise<JoinDetails> {
  const { data } = await supabase.from('call_rooms').select('*').eq('id', roomId).maybeSingle()
  const room = data as CallRoom | null
  if (!room) throw new Error('Call not found')
  if (new Date(room.expires_at).getTime() < Date.now()) throw new Error('This call link has expired. Start a new call.')
  const tokenExpiry = new Date(Math.min(new Date(room.expires_at).getTime(), Date.now() + 8 * 60 * 60 * 1000))
  const token = await createOwnerToken(room.daily_room_name, userName, tokenExpiry)
  return { id: room.id, title: room.title, url: room.url, token }
}

export type FinaliseOutcome = 'ongoing' | 'logged' | 'linked' | 'no-call' | 'waiting'

/**
 * Write a finished call to Meetings. If Trailhead Notes (or an older import)
 * already has the same call, link to that meeting instead of adding a second.
 * Service role: runs from the cron and after the user leaves the call.
 */
export async function finaliseCallRoom(roomId: string): Promise<FinaliseOutcome> {
  const { data } = await supabaseService.from('call_rooms').select('*').eq('id', roomId).maybeSingle()
  const room = data as CallRoom | null
  if (!room) return 'no-call'

  const sessions = await listRoomSessions(room.daily_room_name)
  if (sessions.some((s) => s.ongoing)) return 'ongoing'
  const summary = summariseSessions(sessions)
  const expired = new Date(room.expires_at).getTime() < Date.now()

  if (!summary) {
    // Nobody met yet. Close it off only once the room has expired.
    if (expired) await supabaseService.from('call_rooms').update({ ended_at: new Date().toISOString() }).eq('id', room.id)
    return expired ? 'no-call' : 'waiting'
  }

  const content = {
    title: room.title,
    meeting_date: summary.startedAt,
    duration_seconds: summary.durationSeconds,
    // Daily knows names, not emails.
    attendees: summary.names.map((name) => ({ name, email: '' })),
    source_updated_at: new Date().toISOString(),
  }

  let outcome: FinaliseOutcome = 'logged'
  let meetingId = room.meeting_id
  if (meetingId) {
    const { data: m } = await supabaseService.from('meetings').select('source').eq('id', meetingId).maybeSingle()
    if (m?.source === TRAILHEAD_CALL_SOURCE) {
      await supabaseService.from('meetings').update(content).eq('id', meetingId)
    } else {
      outcome = 'linked'
    }
  } else {
    const start = new Date(summary.startedAt).getTime()
    const { data: notes } = await supabaseService
      .from('meetings')
      .select('id')
      .in('source', ['trailhead_notes', 'granola'])
      .gte('meeting_date', new Date(start - 15 * 60 * 1000).toISOString())
      .lt('meeting_date', summary.endedAt)
      .order('meeting_date', { ascending: true })
      .limit(1)
    const notesRow = (notes ?? [])[0] as { id: string } | undefined
    if (notesRow) {
      meetingId = notesRow.id
      outcome = 'linked'
    } else {
      const base = {
        ...content,
        source: TRAILHEAD_CALL_SOURCE,
        source_id: room.id,
        recorded_by: room.created_by,
      }
      let res = await supabaseService
        .from('meetings')
        .insert({ ...base, calendar_event_id: room.calendar_event_id })
        .select('id, account_id, engagement_id, project_id, product_slug')
        .single()
      // The event already has a meeting (e.g. Google Meet): log without it.
      if (res.error?.code === '23505' && room.calendar_event_id) {
        res = await supabaseService
          .from('meetings')
          .insert(base)
          .select('id, account_id, engagement_id, project_id, product_slug')
          .single()
      }
      if (res.error) throw new Error(res.error.message)
      const row = res.data as MeetingRow
      meetingId = row.id

      type EventLinks = { contact_id: string | null; engagement_id: string | null; project_id: string | null }
      const event: EventLinks | null = room.calendar_event_id
        ? (((
            await supabaseService
              .from('calendar_events')
              .select('contact_id, engagement_id, project_id')
              .eq('id', room.calendar_event_id)
              .maybeSingle()
          ).data as EventLinks | null) ?? null)
        : null
      await autoFileMeeting(row, {
        participants: [],
        accountId: room.account_id,
        engagementId: room.engagement_id,
        projectId: room.project_id,
        event: {
          contact_id: room.contact_id ?? event?.contact_id ?? null,
          engagement_id: event?.engagement_id ?? null,
          project_id: event?.project_id ?? null,
        },
      })
    }
  }

  await supabaseService
    .from('call_rooms')
    .update({ meeting_id: meetingId, ended_at: summary.endedAt })
    .eq('id', room.id)
  return outcome
}

/** Cron sweep: log calls nobody closed from the app (tab shut mid-call). */
export async function finaliseOpenCallRooms(): Promise<{ checked: number; logged: number }> {
  const { data } = await supabaseService
    .from('call_rooms')
    .select('id')
    .is('ended_at', null)
    .gte('created_at', new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString())
    .limit(30)
  let logged = 0
  const rows = (data ?? []) as Array<{ id: string }>
  for (const r of rows) {
    try {
      const outcome = await finaliseCallRoom(r.id)
      if (outcome === 'logged' || outcome === 'linked') logged++
    } catch {
      /* next run */
    }
  }
  return { checked: rows.length, logged }
}
