import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

// Accept either the SSR server client (user-scoped, RLS) or the service client.
async function getSupabase(client?: SupabaseClient): Promise<SupabaseClient> {
  return client ?? ((await createClient()) as unknown as SupabaseClient)
}

import type { MeetingSourceKind } from '@/lib/meetings/view'

export type { MeetingSourceKind }

export interface MeetingAttendee {
  name: string | null
  email: string
}

export interface Meeting {
  id: string
  source: MeetingSourceKind
  source_id: string | null
  title: string
  summary_md: string | null
  raw_notes_md: string | null
  transcript: string | null
  meeting_date: string | null
  duration_seconds: number | null
  attendees: MeetingAttendee[]
  account_id: string | null
  engagement_id: string | null
  project_id: string | null
  product_slug: string | null
  filed_at: string | null
  calendar_event_id: string | null
  meet_link: string | null
  conference_record: string | null
  recording_url: string | null
  notes_doc_url: string | null
  transcript_doc_url: string | null
  artifacts_checked_at: string | null
  artifacts_final: boolean
  recorded_by: string | null
  source_updated_at: string | null
  created_at: string
  updated_at: string
}

export interface MeetingWithRelations extends Meeting {
  /** Primary (auto-linked) account — kept for backward compatibility. */
  account: { id: string; name: string } | null
  /** Full editable set of linked accounts (includes the primary). */
  accounts: { id: string; name: string }[]
  contactIds: string[]
  engagement: { id: string; name: string; code: string | null } | null
  project: { id: string; name: string } | null
  openActions: number
}

export interface MeetingAction {
  id: string
  meeting_id: string
  position: number
  text: string
  owner_text: string | null
  due_text: string | null
  due_date: string | null
  assignee_person_id: string | null
  status: 'open' | 'created' | 'dismissed'
  task_id: string | null
}

// account_id and meeting_accounts both relate meetings→accounts, so the direct
// (primary) embed must name its FK column or PostgREST errors on the ambiguity.
// The list leaves out transcript and raw notes, which can be large.
const LIST_COLUMNS =
  'id, source, source_id, title, summary_md, meeting_date, duration_seconds, attendees, account_id, engagement_id, project_id, product_slug, filed_at, calendar_event_id, meet_link, recording_url, notes_doc_url, transcript_doc_url, artifacts_final, source_updated_at, created_at, updated_at'
const RELATIONS =
  'account:accounts!account_id(id,name), meeting_contacts(contact_id), meeting_accounts(account:accounts(id,name)), engagement:engagements(id,name,code), project:projects(id,name,title), meeting_actions(id,status)'
const LIST_SELECT = `${LIST_COLUMNS}, ${RELATIONS}`
const DETAIL_SELECT = `*, ${RELATIONS}`

type RawRow = Record<string, unknown> & {
  account?: { id: string; name: string } | null
  meeting_contacts?: Array<{ contact_id: string }> | null
  meeting_accounts?: Array<{ account: { id: string; name: string } | null }> | null
  engagement?: { id: string; name: string; code: string | null } | null
  project?: { id: string; name: string; title: string | null } | null
  meeting_actions?: Array<{ id: string; status: string }> | null
}

function normalize(row: RawRow): MeetingWithRelations {
  const { meeting_contacts, meeting_accounts, account, engagement, project, meeting_actions, ...rest } = row
  const accounts = (meeting_accounts ?? [])
    .map((r) => r.account)
    .filter((a): a is { id: string; name: string } => !!a)
    .sort((a, b) => a.name.localeCompare(b.name))
  const base = rest as unknown as Meeting
  return {
    ...base,
    raw_notes_md: base.raw_notes_md ?? null,
    transcript: base.transcript ?? null,
    calendar_event_id: base.calendar_event_id ?? null,
    meet_link: base.meet_link ?? null,
    conference_record: base.conference_record ?? null,
    recording_url: base.recording_url ?? null,
    notes_doc_url: base.notes_doc_url ?? null,
    transcript_doc_url: base.transcript_doc_url ?? null,
    artifacts_checked_at: base.artifacts_checked_at ?? null,
    artifacts_final: base.artifacts_final ?? false,
    recorded_by: base.recorded_by ?? null,
    attendees: Array.isArray(base.attendees) ? base.attendees : [],
    account: account ?? null,
    accounts,
    contactIds: (meeting_contacts ?? []).map((r) => r.contact_id),
    engagement: engagement ?? null,
    project: project ? { id: project.id, name: project.title || project.name } : null,
    openActions: (meeting_actions ?? []).filter((a) => a.status === 'open').length,
  }
}

/** All meetings, newest meeting first, for the Meetings list page. */
export async function listMeetings(client?: SupabaseClient): Promise<MeetingWithRelations[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('meetings')
    .select(LIST_SELECT)
    .order('meeting_date', { ascending: false, nullsFirst: false })
  if (error) throw new Error(error.message || 'Failed to load meetings')
  return (data ?? []).map((r) => normalize(r as unknown as RawRow))
}

export async function getMeeting(
  id: string,
  client?: SupabaseClient
): Promise<MeetingWithRelations | null> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase.from('meetings').select(DETAIL_SELECT).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message || 'Failed to load meeting')
  return data ? normalize(data as RawRow) : null
}

export async function listMeetingActions(meetingId: string, client?: SupabaseClient): Promise<MeetingAction[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('meeting_actions')
    .select('id, meeting_id, position, text, owner_text, due_text, due_date, assignee_person_id, status, task_id')
    .eq('meeting_id', meetingId)
    .order('position')
  if (error) throw new Error(error.message || 'Failed to load actions')
  return (data ?? []) as MeetingAction[]
}

async function listByIds(ids: string[], supabase: SupabaseClient): Promise<MeetingWithRelations[]> {
  if (ids.length === 0) return []
  const { data, error } = await supabase
    .from('meetings')
    .select(LIST_SELECT)
    .in('id', ids)
    .order('meeting_date', { ascending: false, nullsFirst: false })
  if (error) throw new Error(error.message || 'Failed to load meetings')
  return (data ?? []).map((r) => normalize(r as unknown as RawRow))
}

export async function listMeetingsForAccount(
  accountId: string,
  client?: SupabaseClient
): Promise<MeetingWithRelations[]> {
  const supabase = await getSupabase(client)
  // Via the many-to-many join so a meeting linked to several accounts shows under
  // each. Backfilled from the legacy account_id, so this is a superset of it.
  const { data: links, error: linkError } = await supabase
    .from('meeting_accounts')
    .select('meeting_id')
    .eq('account_id', accountId)
  if (linkError) throw new Error(linkError.message || 'Failed to load meetings')
  return listByIds(Array.from(new Set((links ?? []).map((l) => l.meeting_id as string))), supabase)
}

export async function listMeetingsForContact(
  contactId: string,
  client?: SupabaseClient
): Promise<MeetingWithRelations[]> {
  const supabase = await getSupabase(client)
  const { data: links, error: linkError } = await supabase
    .from('meeting_contacts')
    .select('meeting_id')
    .eq('contact_id', contactId)
  if (linkError) throw new Error(linkError.message || 'Failed to load meetings')
  return listByIds((links ?? []).map((l) => l.meeting_id as string), supabase)
}

export async function listMeetingsForEngagement(
  engagementId: string,
  projectIds: string[],
  client?: SupabaseClient
): Promise<MeetingWithRelations[]> {
  const supabase = await getSupabase(client)
  const filter = [`engagement_id.eq.${engagementId}`, ...projectIds.map((id) => `project_id.eq.${id}`)].join(',')
  const { data, error } = await supabase
    .from('meetings')
    .select(LIST_SELECT)
    .or(filter)
    .order('meeting_date', { ascending: false, nullsFirst: false })
  if (error) throw new Error(error.message || 'Failed to load meetings')
  return (data ?? []).map((r) => normalize(r as unknown as RawRow))
}

export async function listMeetingsForProject(
  projectId: string,
  client?: SupabaseClient
): Promise<MeetingWithRelations[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('meetings')
    .select(LIST_SELECT)
    .eq('project_id', projectId)
    .order('meeting_date', { ascending: false, nullsFirst: false })
  if (error) throw new Error(error.message || 'Failed to load meetings')
  return (data ?? []).map((r) => normalize(r as unknown as RawRow))
}
