import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import MeetingSummary from '@/components/os/MeetingSummary'
import MeetingActionsPanel, { type ActionRow } from '@/components/os/meetings/MeetingActionsPanel'
import MeetCard from '@/components/os/meetings/MeetCard'
import { requireModule } from '@/lib/auth/seat-guard'
import { getMeeting, listMeetingActions } from '@/lib/db/meetings'
import { MEETING_SOURCE_LABELS, fmtDuration, fmtMeetingDate } from '@/lib/meetings/view'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Meeting' }
export const dynamic = 'force-dynamic'

export default async function SeatMeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const access = await requireModule(['projects', 'tasks', 'contacts'])
  const supabase = await createClient()
  const meeting = await getMeeting(id, supabase).catch(() => null)
  if (!meeting) notFound()

  const [actions, { data: peopleRows }] = await Promise.all([
    listMeetingActions(id, supabase).catch(() => []),
    supabase.from('people').select('id, full_name'),
  ])
  const people = ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map((p) => ({ id: p.id, name: p.full_name }))
  const actionRows: ActionRow[] = actions
    .filter((a) => a.status !== 'dismissed')
    .map((a) => ({ ...a, taskHref: null }))
  const area = meeting.product_slug ? access.products.find((p) => p.slug === meeting.product_slug)?.label : null
  const description = [
    fmtMeetingDate(meeting.meeting_date, 'full'),
    fmtDuration(meeting.duration_seconds),
    area ?? meeting.project?.name ?? null,
    MEETING_SOURCE_LABELS[meeting.source] ?? meeting.source,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="space-y-5">
      <PageHeader back={{ href: '/sales/meetings', label: 'Meetings' }} title={meeting.title || 'Untitled meeting'} description={description} />

      {meeting.attendees.length > 0 ? (
        <div className="os-card p-6">
          <h2 className="os-label">Attendees</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {meeting.attendees.map((a, i) => (
              <span key={`${a.email}-${i}`} className="rounded-pill border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1 text-xs text-[var(--text-2)]">
                {a.name || a.email}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {meeting.meet_link ? (
        <MeetCard
          meetingId={meeting.id}
          meetLink={meeting.meet_link}
          eventLink={null}
          recordingUrl={meeting.recording_url}
          notesDocUrl={meeting.notes_doc_url}
          transcriptDocUrl={meeting.transcript_doc_url}
          checkedAt={meeting.artifacts_checked_at}
          final={meeting.artifacts_final}
          canCheck={false}
        />
      ) : null}

      {actionRows.length > 0 ? (
        <MeetingActionsPanel meetingId={meeting.id} actions={actionRows} people={people} readOnly filedOn={null} />
      ) : null}

      <div className="os-card p-6">
        <h2 className="os-label">{meeting.source === 'google_meet' ? 'Gemini notes' : 'Notes'}</h2>
        <div className="mt-3">
          <MeetingSummary markdown={meeting.summary_md} />
        </div>
      </div>

    </div>
  )
}
