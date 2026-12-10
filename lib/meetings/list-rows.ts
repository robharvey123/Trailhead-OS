import type { MeetingWithRelations } from '@/lib/db/meetings'
import type { MeetingListRow } from '@/components/os/meetings/MeetingsListClient'

export function toMeetingListRows(meetings: MeetingWithRelations[], areaLabels: Map<string, string>): MeetingListRow[] {
  return meetings.map((m) => ({
    id: m.id,
    title: m.title,
    meeting_date: m.meeting_date,
    duration_seconds: m.duration_seconds,
    source: m.source,
    attendees: m.attendees.length,
    accounts: m.accounts,
    engagement: m.engagement ? m.engagement.name : null,
    project: m.project?.name ?? null,
    area: m.product_slug ? areaLabels.get(m.product_slug) ?? m.product_slug : null,
    openActions: m.openActions,
    filed_at: m.filed_at,
    engagement_id: m.engagement_id,
    project_id: m.project_id,
    product_slug: m.product_slug,
    hasMeet: !!m.meet_link,
    hasRecording: !!m.recording_url,
    hasGeminiNotes: !!m.notes_doc_url,
  }))
}
