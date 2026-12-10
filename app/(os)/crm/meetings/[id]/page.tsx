import Link from 'next/link'
import { notFound } from 'next/navigation'
import { mockupFontVars } from '@/lib/fonts'
import { createClient } from '@/lib/supabase/server'
import { getMeeting, listMeetingActions } from '@/lib/db/meetings'
import { MEETING_SOURCE_LABELS, fmtDuration, fmtMeetingDate } from '@/lib/meetings/view'
import MeetingSummary from '@/components/os/MeetingSummary'
import MeetingLinksEditor, { type LinkItem } from '@/components/os/MeetingLinksEditor'
import MeetingFilingCard from '@/components/os/meetings/MeetingFilingCard'
import MeetingActionsPanel, { type ActionRow } from '@/components/os/meetings/MeetingActionsPanel'
import MeetCard from '@/components/os/meetings/MeetCard'
import PageHeader from '@/components/ui/PageHeader'

export const metadata = { title: 'Meeting' }

export default async function MeetingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const meeting = await getMeeting(id, supabase).catch(() => null)

  if (!meeting) {
    notFound()
  }

  // Pickers, attendee cross-linking and the action owners.
  const [
    { data: allAccountRows },
    { data: allContactRows },
    { data: linkedContactRows },
    { data: engagementRows },
    { data: projectRows },
    { data: productRows },
    { data: peopleRows },
    actions,
  ] = await Promise.all([
    supabase.from('accounts').select('id, name').eq('record_type', 'sales').order('name'),
    supabase.from('contacts').select('id, name, email, company').order('name'),
    meeting.contactIds.length > 0
      ? supabase.from('contacts').select('id, name, email').in('id', meeting.contactIds)
      : Promise.resolve({ data: [] as Array<{ id: string; name: string; email: string | null }> }),
    supabase.from('engagements').select('id, name, code, status').order('name'),
    supabase.from('projects').select('id, name, title, status').order('name'),
    supabase.from('team_products').select('slug, label').order('sort_order'),
    supabase.from('people').select('id, full_name').eq('is_active', true).order('full_name'),
    listMeetingActions(id, supabase).catch(() => []),
  ])
  const { data: calendarEvent } = meeting.calendar_event_id
    ? await supabase.from('calendar_events').select('html_link').eq('id', meeting.calendar_event_id).maybeSingle()
    : { data: null }
  const isMeet = meeting.source === 'google_meet'

  const allAccounts: LinkItem[] = (allAccountRows ?? []).map((a) => ({ id: a.id, name: a.name }))
  const allContacts: LinkItem[] = (allContactRows ?? []).map((c) => ({
    id: c.id, name: c.name, sub: c.email ?? c.company ?? null,
  }))
  const linkedContacts: LinkItem[] = (linkedContactRows ?? []).map((c) => ({ id: c.id, name: c.name, sub: c.email ?? null }))

  const contactByEmail = new Map<string, { id: string; name: string }>()
  for (const c of (linkedContactRows ?? []) as Array<{ id: string; name: string; email: string | null }>) {
    if (c.email) contactByEmail.set(c.email.trim().toLowerCase(), { id: c.id, name: c.name })
  }

  // Closed engagements and finished projects only appear when already chosen.
  const engagements = ((engagementRows ?? []) as Array<{ id: string; name: string; code: string | null; status: string | null }>)
    .filter((e) => e.id === meeting.engagement_id || !/^(ended|cancelled|completed)$/i.test(e.status ?? ''))
    .map((e) => ({ id: e.id, name: e.name, sub: e.code }))
  const projects = ((projectRows ?? []) as Array<{ id: string; name: string; title: string | null; status: string | null }>)
    .filter((p) => p.id === meeting.project_id || !/^(completed|cancelled)$/i.test(p.status ?? ''))
    .map((p) => ({ id: p.id, name: p.title || p.name }))
  const products = ((productRows ?? []) as Array<{ slug: string; label: string }>).map((p) => ({ id: p.slug, name: p.label }))
  const people = ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map((p) => ({ id: p.id, name: p.full_name }))

  const actionRows: ActionRow[] = actions.map((a) => ({
    ...a,
    taskHref: a.task_id && meeting.project_id ? `/projects/records/${meeting.project_id}/tasks/${a.task_id}` : null,
  }))
  const filedOn = meeting.project?.name ?? (meeting.engagement ? meeting.engagement.name : null)
  const duration = fmtDuration(meeting.duration_seconds)
  const description = [
    fmtMeetingDate(meeting.meeting_date, 'full'),
    duration,
    MEETING_SOURCE_LABELS[meeting.source] ?? meeting.source,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <div className="os-narrow space-y-6">
        <PageHeader
          back={{ href: '/crm/meetings', label: 'Meetings' }}
          title={meeting.title || 'Untitled meeting'}
          description={description}
        />

        {meeting.attendees.length > 0 ? (
          <div className="os-card p-6">
            <h2 className="os-label">Attendees</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {meeting.attendees.map((attendee, i) => {
                const matched = contactByEmail.get(attendee.email.trim().toLowerCase())
                const label = attendee.name || attendee.email
                return matched ? (
                  <Link
                    key={`${attendee.email}-${i}`}
                    href={`/crm/contacts/${matched.id}`}
                    className="rounded-pill border border-[var(--accent)] bg-[var(--accent-dim)] px-3 py-1 text-xs font-medium text-[var(--accent-strong)] transition hover:bg-[var(--bg)]"
                  >
                    {label}
                  </Link>
                ) : (
                  <span
                    key={`${attendee.email}-${i}`}
                    className="rounded-pill border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1 text-xs text-[var(--text-2)]"
                  >
                    {label}
                  </span>
                )
              })}
            </div>
          </div>
        ) : null}

        {meeting.meet_link ? (
          <MeetCard
            meetingId={meeting.id}
            meetLink={meeting.meet_link}
            eventLink={(calendarEvent?.html_link as string | null | undefined) ?? null}
            recordingUrl={meeting.recording_url}
            notesDocUrl={meeting.notes_doc_url}
            transcriptDocUrl={meeting.transcript_doc_url}
            checkedAt={meeting.artifacts_checked_at}
            final={meeting.artifacts_final}
          />
        ) : null}

        <MeetingFilingCard
          meetingId={meeting.id}
          engagementId={meeting.engagement_id}
          projectId={meeting.project_id}
          productSlug={meeting.product_slug}
          filedAt={meeting.filed_at}
          engagements={engagements}
          projects={projects}
          products={products}
        />

        <MeetingLinksEditor
          meetingId={meeting.id}
          initialAccounts={meeting.accounts}
          initialContacts={linkedContacts}
          allAccounts={allAccounts}
          allContacts={allContacts}
        />

        {actionRows.length > 0 || meeting.source === 'trailhead_notes' || (isMeet && !!meeting.summary_md) ? (
          <MeetingActionsPanel meetingId={meeting.id} actions={actionRows} people={people} filedOn={filedOn} />
        ) : null}

        {isMeet && !meeting.summary_md ? null : (
          <div className="os-card p-6">
            <h2 className="os-label">{isMeet ? 'Gemini notes' : 'Notes'}</h2>
            <div className="mt-3">
              <MeetingSummary markdown={meeting.summary_md} />
            </div>
          </div>
        )}

        {meeting.raw_notes_md ? (
          <details className="os-card p-6">
            <summary className="os-label cursor-pointer">Your notes from the call</summary>
            <div className="mt-3">
              <MeetingSummary markdown={meeting.raw_notes_md} />
            </div>
          </details>
        ) : null}

        {meeting.transcript ? (
          <details className="os-card p-6">
            <summary className="os-label cursor-pointer">Transcript</summary>
            <pre className="mt-3 max-h-[32rem] overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--text-2)]">
              {meeting.transcript}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  )
}
