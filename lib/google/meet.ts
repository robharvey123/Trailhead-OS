import { google, type calendar_v3 } from 'googleapis'
import type { GoogleTokens } from '@/lib/types'
import { parseGeminiDoc, geminiTranscriptText, type GeminiDoc } from '@/lib/meetings/gemini-notes'
import { getAuthenticatedClientForToken } from './oauth'

// Google Meet artifacts for one call: the conference record, the recording,
// the transcript and the Gemini "Take notes for me" Doc.
//
// What Google hands over depends on the Workspace plan and on what was turned
// on in the call. Recording and transcripts need Business Standard or above;
// Gemini notes need Gemini in Meet. A call with none of them still has a
// conference record (start, end, participants). Every lookup is best-effort:
// a 403, 404 or missing artifact becomes null, never an error.

type Auth = Awaited<ReturnType<typeof getAuthenticatedClientForToken>>

interface ConferenceRecord { name?: string; startTime?: string; endTime?: string; space?: string }
interface DocsDestination { document?: string; exportUri?: string }
interface DriveDestination { file?: string; exportUri?: string }
interface Recording { state?: string; driveDestination?: DriveDestination }
interface Transcript { state?: string; docsDestination?: DocsDestination }
interface SmartNote { state?: string; docsDestination?: DocsDestination }
interface Participant {
  signedinUser?: { user?: string; displayName?: string }
  anonymousUser?: { displayName?: string }
  phoneUser?: { displayName?: string }
}

export interface MeetClient {
  auth: Auth
  token: string
  tokenRow: GoogleTokens
}

export async function meetClientFor(tokenRow: GoogleTokens): Promise<MeetClient | null> {
  try {
    const auth = await getAuthenticatedClientForToken(tokenRow)
    const token = (await auth.getAccessToken()).token ?? null
    return token ? { auth, token, tokenRow } : null
  } catch {
    return null
  }
}

async function meetGet<T>(client: MeetClient, path: string): Promise<T | null> {
  try {
    const res = await fetch(`https://meet.googleapis.com/v2/${path}`, {
      headers: { Authorization: `Bearer ${client.token}` },
      cache: 'no-store',
    })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** abc-defg-hij from a Meet link. */
export function meetingCodeFromLink(link: string | null | undefined): string | null {
  if (!link) return null
  const m = link.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i)
  return m ? m[1].toLowerCase() : null
}

/** The conference held in this Meet room nearest the given window, if Google has one. */
export async function findConferenceRecord(
  client: MeetClient,
  meetingCode: string,
  startIso: string,
  endIso: string
): Promise<ConferenceRecord | null> {
  const filter = encodeURIComponent(`space.meeting_code = "${meetingCode}"`)
  const list = await meetGet<{ conferenceRecords?: ConferenceRecord[] }>(client, `conferenceRecords?filter=${filter}&pageSize=25`)
  const records = (list?.conferenceRecords ?? []).filter((r) => r.name)
  if (records.length === 0) return null
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  // A room is reused by a recurring meeting, so keep only calls that started
  // within an hour either side of the slot, then take the nearest.
  const near = records
    .map((r) => ({ r, gap: Math.abs((Date.parse(r.startTime ?? '') || 0) - start) }))
    .filter(({ r, gap }) => gap <= 60 * 60 * 1000 || ((Date.parse(r.startTime ?? '') || 0) >= start && (Date.parse(r.startTime ?? '') || 0) <= end))
    .sort((a, b) => a.gap - b.gap)
  return near[0]?.r ?? null
}

/** Calls this Google account joined since the given time, newest first. */
export async function listRecentConferenceRecords(client: MeetClient, sinceIso: string): Promise<ConferenceRecord[]> {
  const filter = encodeURIComponent(`start_time >= "${sinceIso}"`)
  const list = await meetGet<{ conferenceRecords?: ConferenceRecord[] }>(client, `conferenceRecords?filter=${filter}&pageSize=50`)
  return (list?.conferenceRecords ?? []).filter((r) => r.name)
}

export async function getConferenceRecord(client: MeetClient, name: string): Promise<ConferenceRecord | null> {
  return meetGet<ConferenceRecord>(client, name)
}

export async function listParticipantNames(client: MeetClient, recordName: string): Promise<string[]> {
  const list = await meetGet<{ participants?: Participant[] }>(client, `${recordName}/participants?pageSize=100`)
  const names = (list?.participants ?? [])
    .map((p) => p.signedinUser?.displayName ?? p.anonymousUser?.displayName ?? p.phoneUser?.displayName ?? '')
    .map((n) => n.trim())
    .filter(Boolean)
  return [...new Set(names)]
}

/** Drive file id from a Docs/Drive URL or a bare id. */
export function driveIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const m = url.match(/\/d\/([A-Za-z0-9_-]{20,})/) ?? url.match(/[?&]id=([A-Za-z0-9_-]{20,})/)
  if (m) return m[1]
  return /^[A-Za-z0-9_-]{20,}$/.test(url) ? url : null
}

async function readDoc(auth: Auth, documentId: string): Promise<GeminiDoc | null> {
  try {
    const docs = google.docs({ version: 'v1', auth })
    const res = await docs.documents.get({ documentId, includeTabsContent: true })
    return res.data as GeminiDoc
  } catch {
    return null
  }
}

export interface MeetArtifacts {
  conferenceRecord: string | null
  startTime: string | null
  endTime: string | null
  recordingUrl: string | null
  transcriptDocUrl: string | null
  notesDocUrl: string | null
  /** Gemini notes as the OS's markdown (with an "## Actions" section). */
  notesMd: string | null
  transcript: string | null
  /** True when Google says something is still being generated. */
  pending: boolean
}

/** Gemini notes and recording attached to the calendar event (the organiser's copy). */
function fromEventAttachments(attachments: calendar_v3.Schema$EventAttachment[] | undefined) {
  let notesUrl: string | null = null
  let recordingUrl: string | null = null
  let transcriptUrl: string | null = null
  for (const a of attachments ?? []) {
    const title = a.title ?? ''
    if (!a.fileUrl) continue
    if (/notes by gemini/i.test(title)) notesUrl ??= a.fileUrl
    else if (/transcript/i.test(title) && a.mimeType === 'application/vnd.google-apps.document') transcriptUrl ??= a.fileUrl
    else if ((a.mimeType ?? '').startsWith('video/') || /recording/i.test(title)) recordingUrl ??= a.fileUrl
  }
  return { notesUrl, recordingUrl, transcriptUrl }
}

/**
 * Everything Google has for one call. Pass the conference record when known,
 * and the calendar event's attachments as a fallback for the Gemini Doc.
 */
export async function fetchMeetArtifacts(
  client: MeetClient,
  record: ConferenceRecord | null,
  eventAttachments?: calendar_v3.Schema$EventAttachment[]
): Promise<MeetArtifacts> {
  const out: MeetArtifacts = {
    conferenceRecord: record?.name ?? null,
    startTime: record?.startTime ?? null,
    endTime: record?.endTime ?? null,
    recordingUrl: null,
    transcriptDocUrl: null,
    notesDocUrl: null,
    notesMd: null,
    transcript: null,
    pending: false,
  }

  let notesDocId: string | null = null
  let transcriptDocId: string | null = null

  if (record?.name) {
    const [recordings, transcripts, smartNotes] = await Promise.all([
      meetGet<{ recordings?: Recording[] }>(client, `${record.name}/recordings`),
      meetGet<{ transcripts?: Transcript[] }>(client, `${record.name}/transcripts`),
      meetGet<{ smartNotes?: SmartNote[] }>(client, `${record.name}/smartNotes`),
    ])
    const rec = (recordings?.recordings ?? []).find((r) => r.driveDestination?.exportUri)
    out.recordingUrl = rec?.driveDestination?.exportUri ?? null
    const tr = (transcripts?.transcripts ?? []).find((t) => t.docsDestination?.document)
    if (tr?.docsDestination) {
      transcriptDocId = tr.docsDestination.document ?? null
      out.transcriptDocUrl = tr.docsDestination.exportUri ?? (transcriptDocId ? `https://docs.google.com/document/d/${transcriptDocId}/edit` : null)
    }
    const sn = (smartNotes?.smartNotes ?? []).find((n) => n.docsDestination?.document)
    if (sn?.docsDestination) {
      notesDocId = sn.docsDestination.document ?? null
      out.notesDocUrl = sn.docsDestination.exportUri ?? (notesDocId ? `https://docs.google.com/document/d/${notesDocId}/edit` : null)
    }
    const all = [
      ...(recordings?.recordings ?? []),
      ...(transcripts?.transcripts ?? []),
      ...(smartNotes?.smartNotes ?? []),
    ]
    out.pending = all.some((a) => a.state && a.state !== 'FILE_GENERATED' && a.state !== 'ENDED')
  }

  const attached = fromEventAttachments(eventAttachments)
  if (!notesDocId && attached.notesUrl) {
    notesDocId = driveIdFromUrl(attached.notesUrl)
    out.notesDocUrl = attached.notesUrl
  }
  if (!out.recordingUrl && attached.recordingUrl) out.recordingUrl = attached.recordingUrl
  if (!transcriptDocId && attached.transcriptUrl) {
    transcriptDocId = driveIdFromUrl(attached.transcriptUrl)
    out.transcriptDocUrl = attached.transcriptUrl
  }

  if (notesDocId) {
    const doc = await readDoc(client.auth, notesDocId)
    if (doc) {
      const parsed = parseGeminiDoc(doc)
      out.notesMd = parsed.notesMd
      out.transcript = parsed.transcript
    }
  }
  if (!out.transcript && transcriptDocId) {
    const doc = await readDoc(client.auth, transcriptDocId)
    if (doc) {
      const tabs = doc.tabs ?? []
      out.transcript = geminiTranscriptText(tabs[0]?.documentTab?.body ?? doc.body)
    }
  }

  return out
}

/** The Google Calendar event, for its attendees and attachments. */
export async function getGoogleEvent(
  client: MeetClient,
  calendarId: string,
  eventId: string
): Promise<calendar_v3.Schema$Event | null> {
  try {
    const calendar = google.calendar({ version: 'v3', auth: client.auth })
    const res = await calendar.events.get({ calendarId, eventId })
    return res.data
  } catch {
    return null
  }
}
