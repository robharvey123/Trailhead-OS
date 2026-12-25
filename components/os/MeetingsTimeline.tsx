import Link from 'next/link'
import type { MeetingWithRelations } from '@/lib/db/meetings'
import { MEETING_SOURCE_LABELS, fmtDuration, fmtMeetingDate } from '@/lib/meetings/view'

// Server component: a compact list of meetings for account, contact,
// engagement and project pages. The full notes live on the meeting page.

export default function MeetingsTimeline({
  meetings,
  description = 'Meeting notes from Trailhead Notes, Google Meet and Trailhead calls.',
  emptyText = 'No meetings yet. They appear here once a meeting is filed here.',
  hrefBase = '/crm/meetings',
  bare = false,
}: {
  meetings: MeetingWithRelations[]
  description?: string
  emptyText?: string
  hrefBase?: string
  /** No card wrapper, for use inside a tab that already has one. */
  bare?: boolean
}) {
  const body = (
    <>
      <div>
        <h2 className="os-section-title">Meetings</h2>
        <p className="text-sm text-[var(--text-2)]">{description}</p>
      </div>

      {meetings.length === 0 ? (
        <div className="mt-4 rounded-card border border-dashed border-[var(--border)] px-4 py-8 text-sm text-[var(--text-2)]">
          {emptyText}
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {meetings.map((meeting) => {
            const duration = fmtDuration(meeting.duration_seconds)
            return (
              <Link
                key={meeting.id}
                href={`${hrefBase}/${meeting.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[var(--border)] bg-[var(--surface)] p-4 transition hover:border-[var(--accent)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text)]">{meeting.title || 'Untitled meeting'}</p>
                  <p className="text-xs text-[var(--text-2)]">
                    {fmtMeetingDate(meeting.meeting_date)}
                    {duration ? ` · ${duration}` : ''}
                    {` · ${MEETING_SOURCE_LABELS[meeting.source] ?? meeting.source}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {meeting.openActions > 0 ? (
                    <span className="rounded-chip bg-[var(--amber-dim)] px-2 py-0.5 text-[11px] font-medium text-[var(--amber-strong)]">
                      {meeting.openActions} action{meeting.openActions === 1 ? '' : 's'} to triage
                    </span>
                  ) : null}
                  <span className="rounded-chip border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-2)]">
                    {meeting.attendees.length} attendee{meeting.attendees.length !== 1 ? 's' : ''}
                  </span>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </>
  )
  return bare ? <div>{body}</div> : <div className="os-card p-6">{body}</div>
}
