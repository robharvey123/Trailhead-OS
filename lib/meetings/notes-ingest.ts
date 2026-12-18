// Trailhead Notes → meetings. The Mac app pushes each meeting note here (via
// POST /api/cowork/meetings) once it has enhanced notes, and again when they
// change. Runs with the service role: the Cowork key is the authorisation.
//
// Filing, in order of strength:
//   1. what the app sent explicitly (account, contact, engagement, project,
//      area). An account picked in the app becomes the meeting's account.
//   2. participant emails → contacts → their accounts,
//   3. an OS calendar event overlapping the recording → its contact,
//      engagement and project.
// Automatic links only ever fill gaps. They never overwrite a link someone
// set by hand on the meeting page.

import { supabaseService } from '@/lib/supabase/service'
import { CoworkApiError, optionalIsoDatetime, optionalString } from '@/lib/cowork-api'
import { matchOwner, parseActions, type OwnerCandidate } from '@/lib/meetings/notes-actions'
import { OWN_DOMAINS } from '@/lib/meetings/match'

export const TRAILHEAD_NOTES_SOURCE = 'trailhead_notes'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TEXT = 400_000 // a four-hour transcript is ~250k characters

export interface NotesParticipant {
  name: string | null
  email: string
}

export interface NotesMeetingInput {
  sourceId: string
  title: string
  startedAt: string | null
  durationSeconds: number | null
  participants: NotesParticipant[]
  enhancedMd: string | null
  rawNotesMd: string | null
  transcript: string | null
  accountId: string | null
  /** A contact picked (or just created) in the Send to OS dialog. */
  contactId: string | null
  engagementId: string | null
  projectId: string | null
  productSlug: string | null
}

function optionalUuid(value: unknown, field: string): string | null {
  const v = optionalString(value)
  if (!v) return null
  if (!UUID_RE.test(v)) throw new CoworkApiError(`${field} must be a uuid`, 400)
  return v
}

function clip(value: unknown): string | null {
  const v = typeof value === 'string' ? value.trim() : ''
  return v ? v.slice(0, MAX_TEXT) : null
}

/** Participants arrive as strings or {name, email} objects; keep those with an email. */
export function normaliseParticipants(value: unknown): NotesParticipant[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: NotesParticipant[] = []
  for (const p of value) {
    let email = ''
    let name: string | null = null
    if (typeof p === 'string') {
      const m = p.match(/^\s*(.*?)\s*<([^>]+)>\s*$/)
      email = (m ? m[2] : p).trim().toLowerCase()
      name = m && m[1] ? m[1] : null
    } else if (p && typeof p === 'object') {
      const o = p as Record<string, unknown>
      email = String(o.email ?? '').trim().toLowerCase()
      const n = o.name ?? o.displayName ?? o.display_name
      name = typeof n === 'string' && n.trim() ? n.trim() : null
    }
    if (!email.includes('@') || seen.has(email)) continue
    seen.add(email)
    out.push({ name, email })
  }
  return out.slice(0, 100)
}

const MAX_DURATION_SECONDS = 24 * 60 * 60

export function parseNotesMeetingBody(body: unknown): NotesMeetingInput {
  if (!body || typeof body !== 'object') throw new CoworkApiError('Body must be a JSON object', 400)
  const b = body as Record<string, unknown>
  const sourceId = optionalString(b.source_id != null ? String(b.source_id) : null)
  if (!sourceId || sourceId.length > 200) throw new CoworkApiError('source_id is required', 400)
  const rawDuration = b.duration_seconds == null ? null : Math.round(Number(b.duration_seconds))
  if (rawDuration != null && (!Number.isFinite(rawDuration) || rawDuration < 0)) {
    throw new CoworkApiError('duration_seconds must be a positive number', 400)
  }
  // A length past a day is a timestamp read as a length (some app notes carry
  // epoch ms). Drop it rather than refuse the meeting or overflow the column.
  const duration = rawDuration != null && rawDuration > MAX_DURATION_SECONDS ? null : rawDuration
  const enhancedMd = clip(b.enhanced_md)
  const rawNotesMd = clip(b.raw_notes_md)
  if (!enhancedMd && !rawNotesMd) throw new CoworkApiError('enhanced_md or raw_notes_md is required', 400)
  const product = optionalString(b.product_slug)
  if (product && !/^[a-z0-9-]+$/.test(product)) throw new CoworkApiError('product_slug is not valid', 400)

  return {
    sourceId,
    title: (optionalString(b.title) ?? 'Untitled meeting').slice(0, 300),
    startedAt: optionalIsoDatetime(b.started_at, 'started_at'),
    durationSeconds: duration,
    participants: normaliseParticipants(b.participants),
    enhancedMd,
    rawNotesMd,
    transcript: clip(b.transcript),
    accountId: optionalUuid(b.account_id, 'account_id'),
    contactId: optionalUuid(b.contact_id, 'contact_id'),
    engagementId: optionalUuid(b.engagement_id, 'engagement_id'),
    projectId: optionalUuid(b.project_id, 'project_id'),
    productSlug: product,
  }
}

export type MeetingRow = {
  id: string
  account_id: string | null
  engagement_id: string | null
  project_id: string | null
  product_slug: string | null
}

/** The calendar event that best overlaps the recording, if any. */
export async function overlappingEvent(startedAt: string, durationSeconds: number | null) {
  const start = new Date(startedAt)
  const end = new Date(start.getTime() + Math.max(durationSeconds ?? 0, 15 * 60) * 1000)
  const { data } = await supabaseService
    .from('calendar_events')
    .select('id, title, start_at, end_at, contact_id, engagement_id, project_id')
    .eq('all_day', false)
    .lt('start_at', end.toISOString())
    .gt('end_at', new Date(start.getTime() - 10 * 60 * 1000).toISOString())
    .limit(20)
  const events = (data ?? []) as Array<{
    id: string; start_at: string; end_at: string
    contact_id: string | null; engagement_id: string | null; project_id: string | null
  }>
  let best: (typeof events)[number] | null = null
  let bestScore = -Infinity
  for (const e of events) {
    const s = new Date(e.start_at).getTime()
    const f = new Date(e.end_at).getTime()
    const overlap = Math.min(f, end.getTime()) - Math.max(s, start.getTime())
    const linked = (e.contact_id ? 1 : 0) + (e.engagement_id ? 1 : 0) + (e.project_id ? 1 : 0)
    // Prefer events that are filed somewhere, then the one starting nearest the recording.
    const score = linked * 1e9 + overlap / 1000 - Math.abs(s - start.getTime()) / 1000
    if (score > bestScore) { best = e; bestScore = score }
  }
  return best
}

async function loadOwnerCandidates(): Promise<OwnerCandidate[]> {
  const [{ data: people }, { data: owners }] = await Promise.all([
    supabaseService.from('people').select('id, full_name, auth_user_id').eq('is_active', true),
    supabaseService.from('profiles').select('id').eq('role', 'owner'),
  ])
  const ownerIds = new Set((owners ?? []).map((o) => o.id as string))
  return ((people ?? []) as Array<{ id: string; full_name: string; auth_user_id: string | null }>).map((p) => ({
    id: p.id,
    full_name: p.full_name,
    isOwner: !!p.auth_user_id && ownerIds.has(p.auth_user_id),
  }))
}

/**
 * Refresh the open action rows from the notes. Rows already turned into tasks
 * or dismissed are kept, and an action with the same wording is not re-added.
 */
export async function syncMeetingActions(meetingId: string, markdown: string | null, meetingDate: Date) {
  const parsed = parseActions(markdown, meetingDate).filter((a) => !a.done)
  const { data: existing } = await supabaseService
    .from('meeting_actions')
    .select('id, text, status, assignee_person_id')
    .eq('meeting_id', meetingId)
  const rows = (existing ?? []) as Array<{ id: string; text: string; status: string; assignee_person_id: string | null }>
  const kept = rows.filter((r) => r.status !== 'open')
  // An assignee picked by hand on an open action survives a re-sync.
  const chosen = new Map(
    rows.filter((r) => r.status === 'open' && r.assignee_person_id).map((r) => [r.text.trim().toLowerCase(), r.assignee_person_id])
  )
  const keptText = new Set(kept.map((r) => r.text.trim().toLowerCase()))

  const { error: delError } = await supabaseService
    .from('meeting_actions')
    .delete()
    .eq('meeting_id', meetingId)
    .eq('status', 'open')
  if (delError) throw new Error(delError.message)

  const fresh = parsed.filter((a) => !keptText.has(a.text.trim().toLowerCase()))
  if (fresh.length === 0) return { open: 0 }
  const people = await loadOwnerCandidates()
  const { error } = await supabaseService.from('meeting_actions').insert(
    fresh.map((a, i) => ({
      meeting_id: meetingId,
      position: kept.length + i,
      text: a.text.slice(0, 1000),
      owner_text: a.owner,
      due_text: a.dueText,
      due_date: a.dueDate,
      assignee_person_id: chosen.get(a.text.trim().toLowerCase()) ?? matchOwner(a.owner, people),
      status: 'open',
    }))
  )
  if (error) throw new Error(error.message)
  return { open: fresh.length }
}

async function linkContacts(meetingId: string, participants: NotesParticipant[], extraContactIds: string[]) {
  const emails = participants
    .map((p) => p.email)
    .filter((e) => !OWN_DOMAINS.has(e.split('@').pop() ?? ''))
  const contacts: Array<{ id: string; account_id: string | null }> = []
  if (emails.length > 0) {
    const { data } = await supabaseService.from('contacts').select('id, account_id, email').in('email', emails)
    contacts.push(...((data ?? []) as Array<{ id: string; account_id: string | null }>))
    // Emails are stored in mixed case in places; catch those too.
    if (contacts.length < emails.length) {
      const { data: ci } = await supabaseService
        .from('contacts')
        .select('id, account_id, email')
        .or(emails.map((e) => `email.ilike.${e.replace(/[%_,()]/g, '')}`).join(','))
      for (const c of (ci ?? []) as Array<{ id: string; account_id: string | null }>) {
        if (!contacts.some((x) => x.id === c.id)) contacts.push(c)
      }
    }
  }
  const extra = [...new Set(extraContactIds)].filter((id) => !contacts.some((c) => c.id === id))
  if (extra.length > 0) {
    const { data } = await supabaseService.from('contacts').select('id, account_id').in('id', extra)
    contacts.push(...((data ?? []) as Array<{ id: string; account_id: string | null }>))
  }
  if (contacts.length === 0) return { contactIds: [] as string[], accountIds: [] as string[] }

  const contactIds = [...new Set(contacts.map((c) => c.id))]
  await supabaseService
    .from('meeting_contacts')
    .upsert(contactIds.map((contact_id) => ({ meeting_id: meetingId, contact_id })), {
      onConflict: 'meeting_id,contact_id',
      ignoreDuplicates: true,
    })
  const accountIds = [...new Set(contacts.map((c) => c.account_id).filter((a): a is string => !!a))]
  return { contactIds, accountIds }
}

export interface IngestResult {
  id: string
  created: boolean
  links: { accounts: number; contacts: number; engagement: boolean; project: boolean; area: string | null }
  openActions: number
}

export interface AutoFileInput {
  participants: NotesParticipant[]
  accountId?: string | null
  /** A contact chosen by hand. Linked, and its account counts as a hint. */
  contactId?: string | null
  engagementId?: string | null
  projectId?: string | null
  productSlug?: string | null
  /** The calendar event the meeting happened in, if known. */
  event: { contact_id: string | null; engagement_id: string | null; project_id: string | null } | null
}

export interface AutoFileResult {
  contactIds: string[]
  accountIds: string[]
  engagementId: string | null
  projectId: string | null
  productSlug: string | null
}

/**
 * File a meeting from what we know: explicit picks first, then the calendar
 * event, then the project's area and engagement, then attendee emails →
 * contacts → accounts. Only fills gaps; never overwrites a link set by hand.
 */
export async function autoFileMeeting(row: MeetingRow, input: AutoFileInput): Promise<AutoFileResult> {
  const next: Partial<MeetingRow> = {}
  if (input.engagementId) next.engagement_id = input.engagementId
  if (input.projectId) next.project_id = input.projectId
  if (input.productSlug) next.product_slug = input.productSlug

  const event = input.event
  if (event) {
    if (!row.engagement_id && !next.engagement_id && event.engagement_id) next.engagement_id = event.engagement_id
    if (!row.project_id && !next.project_id && event.project_id) next.project_id = event.project_id
  }

  const projectId = next.project_id ?? row.project_id
  if (projectId && ((!row.product_slug && !next.product_slug) || (!row.engagement_id && !next.engagement_id))) {
    const { data: project } = await supabaseService
      .from('projects')
      .select('product_slug, engagement_id')
      .eq('id', projectId)
      .maybeSingle()
    if (project?.product_slug && !row.product_slug && !next.product_slug) next.product_slug = project.product_slug as string
    if (project?.engagement_id && !row.engagement_id && !next.engagement_id) next.engagement_id = project.engagement_id as string
  }

  const { contactIds, accountIds: contactAccounts } = await linkContacts(
    row.id,
    input.participants,
    [input.contactId, event?.contact_id].filter((id): id is string => !!id)
  )

  const accountIds = new Set(contactAccounts)
  if (input.accountId) accountIds.add(input.accountId)
  const engagementId = next.engagement_id ?? row.engagement_id
  if (engagementId) {
    const { data: eng } = await supabaseService
      .from('engagements')
      .select('end_client_account_id')
      .eq('id', engagementId)
      .maybeSingle()
    if (eng?.end_client_account_id) accountIds.add(eng.end_client_account_id as string)
  }
  if (accountIds.size > 0) {
    await supabaseService
      .from('meeting_accounts')
      .upsert([...accountIds].map((account_id) => ({ meeting_id: row.id, account_id })), {
        onConflict: 'meeting_id,account_id',
        ignoreDuplicates: true,
      })
    // An account picked by hand is the meeting's account, even over one a
    // previous auto-sync guessed. Guesses only fill an empty slot.
    if (input.accountId && row.account_id !== input.accountId) next.account_id = input.accountId
    else if (!row.account_id) next.account_id = [...accountIds][0]
  }

  if (Object.keys(next).length > 0) {
    const { error } = await supabaseService.from('meetings').update(next).eq('id', row.id)
    if (error) throw new Error(error.message)
  }

  return {
    contactIds,
    accountIds: [...accountIds],
    engagementId: engagementId ?? null,
    projectId: projectId ?? null,
    productSlug: next.product_slug ?? row.product_slug ?? null,
  }
}

const ROW_COLUMNS = 'id, account_id, engagement_id, project_id, product_slug'

/**
 * A meeting already logged for the same call from Google Meet or a Trailhead
 * call: same calendar event, or (for a Trailhead call) started within 15
 * minutes of the recording.
 */
async function callMeetingToTakeOver(eventId: string | null, startedAt: string | null): Promise<MeetingRow | null> {
  if (eventId) {
    const { data } = await supabaseService
      .from('meetings')
      .select(ROW_COLUMNS)
      .in('source', ['google_meet', 'trailhead_call'])
      .eq('calendar_event_id', eventId)
      .limit(1)
      .maybeSingle()
    if (data) return data as MeetingRow
  }
  if (!startedAt) return null
  const start = new Date(startedAt).getTime()
  const { data } = await supabaseService
    .from('meetings')
    .select(ROW_COLUMNS)
    .eq('source', 'trailhead_call')
    .gte('meeting_date', new Date(start - 15 * 60 * 1000).toISOString())
    .lte('meeting_date', new Date(start + 15 * 60 * 1000).toISOString())
    .limit(1)
    .maybeSingle()
  return (data as MeetingRow | null) ?? null
}

export async function ingestNotesMeeting(input: NotesMeetingInput): Promise<IngestResult> {
  const { data: existing } = await supabaseService
    .from('meetings')
    .select(ROW_COLUMNS)
    .eq('source', TRAILHEAD_NOTES_SOURCE)
    .eq('source_id', input.sourceId)
    .maybeSingle()
  const prior = existing as MeetingRow | null

  const content = {
    title: input.title,
    summary_md: input.enhancedMd,
    raw_notes_md: input.rawNotesMd,
    transcript: input.transcript,
    meeting_date: input.startedAt,
    duration_seconds: input.durationSeconds,
    attendees: input.participants,
    source_updated_at: new Date().toISOString(),
  }

  const event = input.startedAt ? await overlappingEvent(input.startedAt, input.durationSeconds) : null

  let row: MeetingRow
  if (prior) {
    const { data, error } = await supabaseService
      .from('meetings')
      .update(content)
      .eq('id', prior.id)
      .select(ROW_COLUMNS)
      .single()
    if (error) throw new Error(error.message)
    row = data as MeetingRow
  } else {
    // The same call may already be here from Google Meet. Take that meeting
    // over (keeping its Meet links and filing) rather than making a second one.
    const meetRow = await callMeetingToTakeOver(event?.id ?? null, input.startedAt)
    if (meetRow) {
      const { data, error } = await supabaseService
        .from('meetings')
        .update({ ...content, source: TRAILHEAD_NOTES_SOURCE, source_id: input.sourceId })
        .eq('id', (meetRow as MeetingRow).id)
        .select(ROW_COLUMNS)
        .single()
      if (error) throw new Error(error.message)
      row = data as MeetingRow
    } else {
      const { data, error } = await supabaseService
        .from('meetings')
        .insert({ ...content, source: TRAILHEAD_NOTES_SOURCE, source_id: input.sourceId })
        .select(ROW_COLUMNS)
        .single()
      if (error) throw new Error(error.message)
      row = data as MeetingRow
    }
  }

  const filed = await autoFileMeeting(row, {
    participants: input.participants,
    accountId: input.accountId,
    contactId: input.contactId,
    engagementId: input.engagementId,
    projectId: input.projectId,
    productSlug: input.productSlug,
    event,
  })

  const { open } = await syncMeetingActions(
    row.id,
    input.enhancedMd,
    input.startedAt ? new Date(input.startedAt) : new Date()
  )

  return {
    id: row.id,
    created: !prior,
    links: {
      accounts: filed.accountIds.length,
      contacts: filed.contactIds.length,
      engagement: !!filed.engagementId,
      project: !!filed.projectId,
      area: filed.productSlug,
    },
    openActions: open,
  }
}
