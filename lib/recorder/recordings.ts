// The call recorder's server side: start a recording, take its transcribed
// pieces as they arrive, then write the call up and file it in Meetings.
// Callers check the session; this runs with the service role.

import { supabaseService } from '@/lib/supabase/service'
import { CoworkApiError } from '@/lib/cowork-api'
import { ingestNotesMeeting, normaliseParticipants, type NotesParticipant } from '@/lib/meetings/notes-ingest'
import { buildTranscript, wordCount, type RecordingStream, type TranscriptPiece } from './transcript'
import { enhanceCall } from './enhance'
import { transcribePiece } from './transcribe'

export const RECORDING_MODES = ['daily', 'tab', 'system', 'mic'] as const
export type RecordingMode = (typeof RECORDING_MODES)[number]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A piece is ~30 s of 32 kbps opus (~120 KB); allow plenty of headroom. */
export const MAX_PIECE_BYTES = 4 * 1024 * 1024
/** Fewer words than this is a recording of silence, not a call. */
const MIN_WORDS = 15
const PLACEHOLDER_TITLES = new Set(['call', 'phone call', 'recorded call', 'untitled meeting'])

export function sourceIdFor(recordingId: string) {
  return `os-rec-${recordingId}`
}

export interface StartRecordingInput {
  title?: unknown
  mode?: unknown
  calendarEventId?: unknown
  callRoomId?: unknown
  accountId?: unknown
  contactId?: unknown
  participants?: unknown
}

export async function startRecording(input: StartRecordingInput, userId: string): Promise<{ id: string; title: string }> {
  const mode = RECORDING_MODES.includes(input.mode as RecordingMode) ? (input.mode as RecordingMode) : 'mic'
  const eventId = typeof input.calendarEventId === 'string' && UUID_RE.test(input.calendarEventId) ? input.calendarEventId : null
  const roomId = typeof input.callRoomId === 'string' && UUID_RE.test(input.callRoomId) ? input.callRoomId : null
  let accountId = typeof input.accountId === 'string' && UUID_RE.test(input.accountId) ? input.accountId : null
  const contactId = typeof input.contactId === 'string' && UUID_RE.test(input.contactId) ? input.contactId : null
  let title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : ''

  let participants: NotesParticipant[] = normaliseParticipants(input.participants)
  if (eventId) {
    const { data: event } = await supabaseService
      .from('calendar_events')
      .select('title, contact:contacts(name, email)')
      .eq('id', eventId)
      .maybeSingle()
    if (event) {
      if (!title) title = String(event.title ?? '')
      const contact = (Array.isArray(event.contact) ? event.contact[0] : event.contact) as
        | { name: string | null; email: string | null }
        | null
      if (contact?.email) participants = normaliseParticipants([...participants, contact])
    }
  }

  if (contactId) {
    const { data: contact } = await supabaseService
      .from('contacts')
      .select('name, email, account_id')
      .eq('id', contactId)
      .maybeSingle()
    if (contact?.email) participants = normaliseParticipants([...participants, { name: contact.name, email: contact.email }])
    accountId = accountId ?? ((contact?.account_id as string | null) ?? null)
  }

  const { data, error } = await supabaseService
    .from('meeting_recordings')
    .insert({
      title: title || 'Call',
      mode,
      calendar_event_id: eventId,
      call_room_id: roomId,
      account_id: accountId,
      contact_id: contactId,
      participants,
      created_by: userId,
    })
    .select('id, title')
    .single()
  if (error) throw new Error(error.message)
  return data as { id: string; title: string }
}

/** First name of the person who recorded, from their people row. */
async function recorderFirstName(userId: string | null): Promise<string | null> {
  if (!userId) return null
  const { data } = await supabaseService.from('people').select('full_name').eq('auth_user_id', userId).maybeSingle()
  const first = String((data as { full_name?: string | null } | null)?.full_name ?? '').trim().split(/\s+/)[0]
  return first || null
}

async function loadRecording(id: string) {
  if (!UUID_RE.test(id)) throw new CoworkApiError('Recording not found', 404)
  const { data, error } = await supabaseService
    .from('meeting_recordings')
    .select('id, title, mode, calendar_event_id, call_room_id, account_id, contact_id, created_by, participants, started_at, ended_at, status, meeting_id')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new CoworkApiError('Recording not found', 404)
  return data as {
    id: string
    title: string
    mode: RecordingMode
    calendar_event_id: string | null
    call_room_id: string | null
    account_id: string | null
    contact_id: string | null
    created_by: string | null
    participants: NotesParticipant[]
    started_at: string
    ended_at: string | null
    status: string
    meeting_id: string | null
  }
}

export interface PieceInput {
  stream: RecordingStream
  seq: number
  offsetMs: number
  durationMs: number
  audio: Blob
}

export function parsePieceForm(form: FormData): PieceInput {
  const stream = form.get('stream')
  if (stream !== 'me' && stream !== 'them') throw new CoworkApiError('stream must be me or them', 400)
  const seq = Number(form.get('seq'))
  const offsetMs = Number(form.get('offset_ms'))
  const durationMs = Number(form.get('duration_ms'))
  if (!Number.isInteger(seq) || seq < 0 || seq > 100_000) throw new CoworkApiError('seq is not valid', 400)
  if (!Number.isFinite(offsetMs) || offsetMs < 0) throw new CoworkApiError('offset_ms is not valid', 400)
  const audio = form.get('audio')
  if (!(audio instanceof Blob) || audio.size === 0) throw new CoworkApiError('audio is required', 400)
  if (audio.size > MAX_PIECE_BYTES) throw new CoworkApiError('audio piece is too large', 413)
  return {
    stream,
    seq,
    offsetMs: Math.round(offsetMs),
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0,
    audio,
  }
}

function extensionFor(type: string) {
  if (type.includes('mp4') || type.includes('aac')) return 'm4a'
  if (type.includes('ogg')) return 'ogg'
  return 'webm'
}

/** Transcribes one piece and stores its text. Sending the same piece twice is harmless. */
export async function addPiece(recordingId: string, piece: PieceInput): Promise<{ words: number }> {
  const recording = await loadRecording(recordingId)
  if (recording.status === 'filed') return { words: 0 }

  let text = ''
  let failure: string | null = null
  try {
    text = await transcribePiece(
      piece.audio,
      `${piece.stream}-${piece.seq}.${extensionFor(piece.audio.type)}`,
      recording.title !== 'Call' ? `A business call: ${recording.title}. UK English.` : 'A business call. UK English.'
    )
  } catch (error) {
    failure = error instanceof Error ? error.message : 'Transcription failed'
  }

  const { error } = await supabaseService.from('meeting_recording_chunks').upsert(
    {
      recording_id: recordingId,
      stream: piece.stream,
      seq: piece.seq,
      offset_ms: piece.offsetMs,
      duration_ms: piece.durationMs,
      text: text || null,
      error: failure,
    },
    { onConflict: 'recording_id,stream,seq' }
  )
  if (error) throw new Error(error.message)
  if (failure) throw new Error(failure)
  return { words: text ? text.split(/\s+/).length : 0 }
}

export interface FinishResult {
  status: 'filed' | 'empty'
  meetingId: string | null
  title: string
  links: { accounts: number; contacts: number; engagement: boolean; project: boolean; area: string | null } | null
  openActions: number
}

/** Puts the transcript together, writes the call up and files it. */
export async function finishRecording(recordingId: string, endedAt?: unknown): Promise<FinishResult> {
  const recording = await loadRecording(recordingId)
  const ended =
    typeof endedAt === 'string' && !Number.isNaN(Date.parse(endedAt)) ? new Date(endedAt).toISOString() : new Date().toISOString()

  await supabaseService
    .from('meeting_recordings')
    .update({ status: 'processing', ended_at: recording.ended_at ?? ended, error: null, updated_at: new Date().toISOString() })
    .eq('id', recordingId)

  try {
    const { data: rows, error } = await supabaseService
      .from('meeting_recording_chunks')
      .select('stream, seq, offset_ms, text, error')
      .eq('recording_id', recordingId)
      .order('offset_ms', { ascending: true })
    if (error) throw new Error(error.message)

    const pieces: TranscriptPiece[] = (rows ?? []).map((r) => ({
      stream: r.stream as RecordingStream,
      seq: r.seq as number,
      offsetMs: r.offset_ms as number,
      text: r.text as string | null,
    }))
    const transcript = buildTranscript(pieces)
    const durationSeconds = Math.max(
      1,
      Math.round((Date.parse(recording.ended_at ?? ended) - Date.parse(recording.started_at)) / 1000)
    )

    // Nothing heard because nothing could be transcribed is a failure, not a quiet call.
    const failed = (rows ?? []).find((r) => r.error && !r.text)
    if (!transcript.trim() && failed) throw new Error(`The call could not be transcribed: ${failed.error as string}`)

    if (wordCount(transcript) < MIN_WORDS) {
      await supabaseService
        .from('meeting_recordings')
        .update({ status: 'empty', updated_at: new Date().toISOString() })
        .eq('id', recordingId)
      return { status: 'empty', meetingId: null, title: recording.title, links: null, openActions: 0 }
    }

    const context: string[] = []
    if (recording.participants.length) {
      context.push(
        `Attendees: ${recording.participants.map((p) => (p.name ? `${p.name} <${p.email}>` : p.email)).join(', ')}`
      )
    }
    const recorderName = await recorderFirstName(recording.created_by)
    if (recording.mode === 'mic') {
      context.push(`Recorded from ${recorderName ?? 'the recorder'}'s microphone only, so every line is labelled "You".`)
    }

    const needsTitle = PLACEHOLDER_TITLES.has(recording.title.trim().toLowerCase())
    const notes = await enhanceCall({
      recorderName,
      title: recording.title,
      needsTitle,
      startedAt: recording.started_at,
      durationSeconds,
      context,
      transcript,
    })

    let engagementId: string | null = null
    let projectId: string | null = null
    let accountId: string | null = recording.account_id
    if (recording.call_room_id) {
      const { data: room } = await supabaseService
        .from('call_rooms')
        .select('account_id, engagement_id, project_id')
        .eq('id', recording.call_room_id)
        .maybeSingle()
      accountId = accountId ?? ((room?.account_id as string | null) ?? null)
      engagementId = (room?.engagement_id as string | null) ?? null
      projectId = (room?.project_id as string | null) ?? null
    }

    const result = await ingestNotesMeeting({
      sourceId: sourceIdFor(recordingId),
      title: notes.title,
      startedAt: recording.started_at,
      durationSeconds,
      participants: recording.participants,
      enhancedMd: notes.markdown,
      rawNotesMd: null,
      transcript,
      accountId,
      contactId: recording.contact_id,
      engagementId,
      projectId,
      productSlug: null,
    })

    await supabaseService
      .from('meeting_recordings')
      .update({ status: 'filed', meeting_id: result.id, title: notes.title, updated_at: new Date().toISOString() })
      .eq('id', recordingId)
    if (recording.call_room_id) {
      await supabaseService.from('call_rooms').update({ meeting_id: result.id }).eq('id', recording.call_room_id).is('meeting_id', null)
    }

    return { status: 'filed', meetingId: result.id, title: notes.title, links: result.links, openActions: result.openActions }
  } catch (error) {
    await supabaseService
      .from('meeting_recordings')
      .update({
        status: 'failed',
        error: error instanceof Error ? error.message.slice(0, 500) : 'Write-up failed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', recordingId)
    throw error
  }
}

/** Recordings that ended in a failure or never finished, newest first, for a retry. */
export async function unfinishedRecordings(limit = 5) {
  const { data } = await supabaseService
    .from('meeting_recordings')
    .select('id, title, status, started_at, error')
    .in('status', ['failed', 'processing', 'recording'])
    .lt('started_at', new Date(Date.now() - 2 * 60 * 1000).toISOString())
    .gt('started_at', new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString())
    .order('started_at', { ascending: false })
    .limit(limit)
  return data ?? []
}
