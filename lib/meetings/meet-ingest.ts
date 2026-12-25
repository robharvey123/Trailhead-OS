// Google Meet → meetings.
//
// 1. Every Google Calendar event with a Meet link that has ended becomes a
//    meeting (source google_meet, keyed on the calendar event), with its
//    attendees and the event's filing. If the call was also recorded in
//    Trailhead Notes (or an older import), the Meet links go on that meeting instead.
// 2. Ad hoc Meet calls (no calendar event) become meetings from the Meet
//    conference record, with participant names.
// 3. For each Meet meeting, Google is asked for the recording, transcript and
//    Gemini notes until they all turn up or three days pass. Gemini's
//    "Next steps" become open actions, like Trailhead Notes' actions.
//
// Runs with the service role from the meet-sync cron and the Check Google Meet button.

import { supabaseService } from '@/lib/supabase/service'
import { getAllGoogleTokens, tokenHasScope } from '@/lib/google/oauth'
import {
  fetchMeetArtifacts,
  findConferenceRecord,
  getConferenceRecord,
  getGoogleEvent,
  listParticipantNames,
  listRecentConferenceRecords,
  meetClientFor,
  meetingCodeFromLink,
  type MeetClient,
} from '@/lib/google/meet'
import { autoFileMeeting, syncMeetingActions, type MeetingRow, type NotesParticipant } from '@/lib/meetings/notes-ingest'
import type { GoogleTokens } from '@/lib/types'

export const GOOGLE_MEET_SOURCE = 'google_meet'
export const MEET_SCOPE = 'https://www.googleapis.com/auth/meetings.space.readonly'

const HOUR = 60 * 60 * 1000
/** Keep asking Google for artifacts this long after the call ends. */
const ARTIFACT_WINDOW = 72 * HOUR
/** No conference record by now means the call never happened in Meet (or not on this account). */
const NO_RECORD_GIVE_UP = 6 * HOUR
/** Leave the call alone until it has properly ended. */
const SETTLE = 5 * 60 * 1000

export interface MeetSyncResult {
  events: number
  created: number
  merged: number
  adHoc: number
  checked: number
  withNotes: number
  errors: number
}

type EventRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  meet_link: string | null
  contact_id: string | null
  engagement_id: string | null
  project_id: string | null
  user_id: string | null
}

type SyncRow = { calendar_event_id: string; gcal_event_id: string; gcal_calendar_id: string | null; google_token_id: string | null }

type PendingRow = {
  id: string
  source: string
  title: string
  calendar_event_id: string | null
  conference_record: string | null
  meet_link: string | null
  meeting_date: string | null
  duration_seconds: number | null
  recorded_by: string | null
  recording_url: string | null
  notes_doc_url: string | null
  transcript_doc_url: string | null
  summary_md: string | null
}

const ROW_COLUMNS = 'id, account_id, engagement_id, project_id, product_slug'

class Tokens {
  private clients = new Map<string, Promise<MeetClient | null>>()
  constructor(private rows: GoogleTokens[]) {}

  usable(): GoogleTokens[] {
    return this.rows.filter((t) => !t.needs_reconnect && tokenHasScope(t, MEET_SCOPE))
  }

  /** The token that synced the event, else the meeting owner's, else the first usable one. */
  pick(tokenId: string | null | undefined, userId?: string | null): GoogleTokens | null {
    const usable = this.usable()
    return (
      usable.find((t) => t.id === tokenId) ??
      (userId ? usable.find((t) => t.user_id === userId) : undefined) ??
      usable[0] ??
      null
    )
  }

  client(row: GoogleTokens): Promise<MeetClient | null> {
    let c = this.clients.get(row.id)
    if (!c) {
      c = meetClientFor(row)
      this.clients.set(row.id, c)
    }
    return c
  }
}

function attendeesFromEvent(ev: { attendees?: Array<{ email?: string | null; displayName?: string | null; resource?: boolean | null }> | null } | null): NotesParticipant[] {
  const seen = new Set<string>()
  const out: NotesParticipant[] = []
  for (const a of ev?.attendees ?? []) {
    const email = (a.email ?? '').trim().toLowerCase()
    if (!email || a.resource || seen.has(email)) continue
    seen.add(email)
    out.push({ name: a.displayName?.trim() || null, email })
  }
  return out
}

async function loadSyncRows(eventIds: string[]): Promise<Map<string, SyncRow>> {
  const map = new Map<string, SyncRow>()
  if (eventIds.length === 0) return map
  const { data } = await supabaseService
    .from('gcal_sync')
    .select('calendar_event_id, gcal_event_id, gcal_calendar_id, google_token_id')
    .in('calendar_event_id', eventIds)
  for (const r of (data ?? []) as SyncRow[]) map.set(r.calendar_event_id, r)
  return map
}

/** Step 1: a meeting for each ended calendar event with a Meet link. */
async function ingestCalendarEvents(tokens: Tokens, sinceIso: string, result: MeetSyncResult) {
  const { data } = await supabaseService
    .from('calendar_events')
    .select('id, title, start_at, end_at, meet_link, contact_id, engagement_id, project_id, user_id')
    .eq('source', 'google')
    .eq('all_day', false)
    .not('meet_link', 'is', null)
    .gte('end_at', sinceIso)
    .lte('end_at', new Date(Date.now() - SETTLE).toISOString())
    .order('start_at', { ascending: true })
  const events = (data ?? []) as EventRow[]
  result.events = events.length
  if (events.length === 0) return

  const { data: existing } = await supabaseService
    .from('meetings')
    .select('calendar_event_id')
    .in('calendar_event_id', events.map((e) => e.id))
  const have = new Set(((existing ?? []) as Array<{ calendar_event_id: string }>).map((r) => r.calendar_event_id))
  const todo = events.filter((e) => !have.has(e.id))
  if (todo.length === 0) return
  const syncs = await loadSyncRows(todo.map((e) => e.id))

  for (const event of todo) {
    try {
      // Already here from Trailhead Notes or an older import? Put the Meet link on that one.
      const start = new Date(event.start_at).getTime()
      const { data: notes } = await supabaseService
        .from('meetings')
        .select('id')
        .in('source', ['trailhead_notes', 'granola'])
        .is('calendar_event_id', null)
        .gte('meeting_date', new Date(start - 15 * 60 * 1000).toISOString())
        .lt('meeting_date', event.end_at)
        .order('meeting_date', { ascending: true })
        .limit(1)
      const notesRow = (notes ?? [])[0] as { id: string } | undefined
      if (notesRow) {
        const { error } = await supabaseService
          .from('meetings')
          .update({ calendar_event_id: event.id, meet_link: event.meet_link })
          .eq('id', notesRow.id)
        if (error) throw new Error(error.message)
        result.merged++
        continue
      }

      const sync = syncs.get(event.id)
      const tokenRow = tokens.pick(sync?.google_token_id, event.user_id)
      const client = tokenRow ? await tokens.client(tokenRow) : null
      const gEvent = client && sync ? await getGoogleEvent(client, sync.gcal_calendar_id || 'primary', sync.gcal_event_id) : null
      const participants = attendeesFromEvent(gEvent)

      const { data: inserted, error } = await supabaseService
        .from('meetings')
        .insert({
          source: GOOGLE_MEET_SOURCE,
          source_id: event.id,
          calendar_event_id: event.id,
          meet_link: event.meet_link,
          title: event.title || 'Google Meet call',
          meeting_date: event.start_at,
          duration_seconds: Math.max(0, Math.round((new Date(event.end_at).getTime() - start) / 1000)),
          attendees: participants,
          recorded_by: tokenRow?.user_id ?? event.user_id ?? null,
          source_updated_at: new Date().toISOString(),
        })
        .select(ROW_COLUMNS)
        .single()
      if (error) {
        // Another run got there first.
        if (error.code === '23505') continue
        throw new Error(error.message)
      }
      await autoFileMeeting(inserted as MeetingRow, {
        participants,
        event: { contact_id: event.contact_id, engagement_id: event.engagement_id, project_id: event.project_id },
      })
      result.created++
    } catch {
      result.errors++
    }
  }
}

/** Step 2: Meet calls with no calendar event. */
async function ingestAdHocCalls(tokens: Tokens, sinceIso: string, result: MeetSyncResult) {
  const [{ data: known }, { data: events }, { data: people }] = await Promise.all([
    supabaseService.from('meetings').select('conference_record').not('conference_record', 'is', null).gte('meeting_date', new Date(Date.parse(sinceIso) - 7 * 24 * HOUR).toISOString()),
    supabaseService.from('calendar_events').select('meet_link').eq('source', 'google').not('meet_link', 'is', null).gte('end_at', new Date(Date.parse(sinceIso) - 24 * HOUR).toISOString()),
    supabaseService.from('people').select('full_name, auth_user_id').not('auth_user_id', 'is', null),
  ])
  const knownRecords = new Set(((known ?? []) as Array<{ conference_record: string }>).map((r) => r.conference_record))
  const eventCodes = new Set(
    ((events ?? []) as Array<{ meet_link: string | null }>).map((e) => meetingCodeFromLink(e.meet_link)).filter((c): c is string => !!c)
  )
  const nameByUser = new Map(((people ?? []) as Array<{ full_name: string; auth_user_id: string }>).map((p) => [p.auth_user_id, p.full_name.toLowerCase()]))

  for (const tokenRow of tokens.usable()) {
    const client = await tokens.client(tokenRow)
    if (!client) continue
    const records = await listRecentConferenceRecords(client, sinceIso)
    for (const record of records) {
      try {
        if (!record.name || !record.endTime || knownRecords.has(record.name)) continue
        if (Date.parse(record.endTime) > Date.now() - SETTLE) continue
        const space = record.space ? await spaceCode(client, record.space) : null
        // Calendar calls are handled in step 1 and picked up by code in step 3.
        if (space && eventCodes.has(space)) continue

        const own = tokenRow.user_id ? nameByUser.get(tokenRow.user_id) : undefined
        const names = (await listParticipantNames(client, record.name)).filter((n) => n.toLowerCase() !== own)
        const title = names.length > 0 ? `Meet call with ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' and others' : ''}` : 'Meet call'
        const start = record.startTime ?? record.endTime
        const { error } = await supabaseService.from('meetings').insert({
          source: GOOGLE_MEET_SOURCE,
          source_id: record.name,
          conference_record: record.name,
          meet_link: space ? `https://meet.google.com/${space}` : null,
          title,
          meeting_date: start,
          duration_seconds: Math.max(0, Math.round((Date.parse(record.endTime) - Date.parse(start)) / 1000)),
          // Meet gives names, not emails, for participants.
          attendees: names.map((name) => ({ name, email: '' })),
          recorded_by: tokenRow.user_id ?? null,
          source_updated_at: new Date().toISOString(),
        })
        if (error && error.code !== '23505') throw new Error(error.message)
        if (!error) result.adHoc++
        knownRecords.add(record.name)
      } catch {
        result.errors++
      }
    }
  }
}

async function spaceCode(client: MeetClient, spaceName: string): Promise<string | null> {
  try {
    const res = await fetch(`https://meet.googleapis.com/v2/${spaceName}`, {
      headers: { Authorization: `Bearer ${client.token}` },
      cache: 'no-store',
    })
    if (!res.ok) return null
    const body = (await res.json()) as { meetingCode?: string }
    return body.meetingCode?.toLowerCase() ?? null
  } catch {
    return null
  }
}

/** Step 3: recording, transcript and Gemini notes for one meeting. */
async function fetchForMeeting(tokens: Tokens, row: PendingRow, force: boolean, result: MeetSyncResult) {
  const start = row.meeting_date ? Date.parse(row.meeting_date) : Date.now()
  const end = start + (row.duration_seconds ?? 0) * 1000
  const age = Date.now() - end
  if (!force && age < SETTLE) return

  const syncs = row.calendar_event_id ? await loadSyncRows([row.calendar_event_id]) : new Map<string, SyncRow>()
  const sync = row.calendar_event_id ? syncs.get(row.calendar_event_id) : undefined
  const tokenRow = tokens.pick(sync?.google_token_id, row.recorded_by)
  const client = tokenRow ? await tokens.client(tokenRow) : null
  if (!client) {
    if (age > ARTIFACT_WINDOW) {
      await supabaseService.from('meetings').update({ artifacts_final: true, artifacts_checked_at: new Date().toISOString() }).eq('id', row.id)
    }
    return
  }
  result.checked++

  let record = row.conference_record ? await getConferenceRecord(client, row.conference_record) : null
  if (!record) {
    const code = meetingCodeFromLink(row.meet_link)
    record = code ? await findConferenceRecord(client, code, new Date(start).toISOString(), new Date(end).toISOString()) : null
  }
  const gEvent = sync && !row.summary_md ? await getGoogleEvent(client, sync.gcal_calendar_id || 'primary', sync.gcal_event_id) : null
  const art = await fetchMeetArtifacts(client, record, gEvent?.attachments ?? undefined)

  const patch: Record<string, unknown> = { artifacts_checked_at: new Date().toISOString() }
  if (art.recordingUrl) patch.recording_url = art.recordingUrl
  if (art.notesDocUrl) patch.notes_doc_url = art.notesDocUrl
  if (art.transcriptDocUrl) patch.transcript_doc_url = art.transcriptDocUrl
  if (art.conferenceRecord && art.conferenceRecord !== row.conference_record) {
    // Only claim the record if no other meeting has it.
    const { data: clash } = await supabaseService.from('meetings').select('id').eq('conference_record', art.conferenceRecord).neq('id', row.id).maybeSingle()
    if (!clash) patch.conference_record = art.conferenceRecord
  }

  const isMeet = row.source === GOOGLE_MEET_SOURCE
  if (isMeet) {
    if (art.startTime && art.endTime) {
      patch.duration_seconds = Math.max(0, Math.round((Date.parse(art.endTime) - Date.parse(art.startTime)) / 1000))
    }
    if (art.notesMd) patch.summary_md = art.notesMd
    if (art.transcript) patch.transcript = art.transcript
    if (art.notesMd || art.transcript) patch.source_updated_at = new Date().toISOString()
  }

  const haveAll = !!(art.notesMd && art.transcript && art.recordingUrl)
  const gaveUp = age > ARTIFACT_WINDOW || (!record && !art.notesDocUrl && age > NO_RECORD_GIVE_UP)
  patch.artifacts_final = (haveAll && !art.pending) || gaveUp

  const { error } = await supabaseService.from('meetings').update(patch).eq('id', row.id)
  if (error) throw new Error(error.message)

  if (art.notesMd) result.withNotes++
  if (isMeet && art.notesMd && art.notesMd !== row.summary_md) {
    await syncMeetingActions(row.id, art.notesMd, new Date(start))
  }
}

const PENDING_COLUMNS =
  'id, source, title, calendar_event_id, conference_record, meet_link, meeting_date, duration_seconds, recorded_by, recording_url, notes_doc_url, transcript_doc_url, summary_md'

export async function syncGoogleMeetMeetings(
  { sinceDays = 3, meetingId }: { sinceDays?: number; meetingId?: string } = {}
): Promise<MeetSyncResult> {
  const result: MeetSyncResult = { events: 0, created: 0, merged: 0, adHoc: 0, checked: 0, withNotes: 0, errors: 0 }
  const tokens = new Tokens(await getAllGoogleTokens())
  if (tokens.usable().length === 0) return result

  if (meetingId) {
    const { data } = await supabaseService.from('meetings').select(PENDING_COLUMNS).eq('id', meetingId).maybeSingle()
    if (data && (data as PendingRow).meet_link) {
      try {
        await fetchForMeeting(tokens, data as PendingRow, true, result)
      } catch {
        result.errors++
      }
    }
    return result
  }

  const sinceIso = new Date(Date.now() - sinceDays * 24 * HOUR).toISOString()
  await ingestCalendarEvents(tokens, sinceIso, result)
  await ingestAdHocCalls(tokens, sinceIso, result)

  const { data: pending } = await supabaseService
    .from('meetings')
    .select(PENDING_COLUMNS)
    .not('meet_link', 'is', null)
    .eq('artifacts_final', false)
    .order('meeting_date', { ascending: false })
    .limit(40)
  for (const row of (pending ?? []) as PendingRow[]) {
    try {
      await fetchForMeeting(tokens, row, false, result)
    } catch {
      result.errors++
    }
  }
  return result
}
