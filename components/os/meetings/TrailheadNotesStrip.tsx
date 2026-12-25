import Link from 'next/link'
import type { MeetingWithRelations } from '@/lib/db/meetings'
import { fmtMeetingDate, meetingNeedsFiling } from '@/lib/meetings/view'

/** Trailhead Notes at the top of Meetings: the latest recording, when it last sent notes, and what needs filing. */
export default function TrailheadNotesStrip({ meetings }: { meetings: MeetingWithRelations[] }) {
  // listMeetings returns newest first.
  const notes = meetings.filter((m) => m.source === 'trailhead_notes')
  const latest = notes[0]
  if (!latest) return null

  const lastReceived = notes.reduce<string | null>(
    (max, m) => (m.source_updated_at && (!max || new Date(m.source_updated_at) > new Date(max)) ? m.source_updated_at : max),
    null
  )
  const toFile = notes.filter((m) => meetingNeedsFiling(m)).length

  return (
    <section aria-label="Trailhead Notes" className="os-card flex flex-wrap items-center justify-between gap-x-8 gap-y-4 p-5">
      <div className="min-w-0 flex-1 basis-64">
        <p className="os-label">Latest from Trailhead Notes</p>
        <Link href={`/crm/meetings/${latest.id}`} className="mt-1 block truncate text-base font-semibold text-[var(--text)] hover:text-[var(--accent-strong)]">
          {latest.title || 'Untitled meeting'}
        </Link>
        <p className="mt-0.5 text-xs text-[var(--text-3)]">{fmtMeetingDate(latest.meeting_date)}</p>
      </div>
      <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <div>
          <dt className="text-xs text-[var(--text-3)]">Recorded</dt>
          <dd className="font-semibold tabular-nums text-[var(--text)]">{notes.length}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--text-3)]">Needs filing</dt>
          <dd className={`font-semibold tabular-nums ${toFile > 0 ? 'text-[var(--amber-strong)]' : 'text-[var(--text)]'}`}>{toFile}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--text-3)]">Notes last received</dt>
          <dd className="font-semibold text-[var(--text)]">{fmtMeetingDate(lastReceived)}</dd>
        </div>
      </dl>
    </section>
  )
}
