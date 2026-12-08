import PageHeader from '@/components/ui/PageHeader'
import MeetingsListClient from '@/components/os/meetings/MeetingsListClient'
import { requireModule } from '@/lib/auth/seat-guard'
import { listMeetings } from '@/lib/db/meetings'
import { toMeetingListRows } from '@/lib/meetings/list-rows'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Meetings' }
export const dynamic = 'force-dynamic'

// Read-only. RLS returns only meetings in this person's areas or on projects
// they can see; engagement-only meetings never reach a seat.
export default async function SeatMeetingsPage() {
  const access = await requireModule(['projects', 'tasks', 'contacts'])
  const supabase = await createClient()
  const meetings = await listMeetings(supabase).catch(() => [])
  const labels = new Map(access.products.map((p) => [p.slug, p.label]))

  return (
    <div className="space-y-5">
      <PageHeader title="Meetings" description="Meeting notes filed in your areas." />
      {meetings.length === 0 ? (
        <div className="os-card px-5 py-6 text-sm text-[color:var(--text-3)]">No meetings in your areas yet.</div>
      ) : (
        <MeetingsListClient meetings={toMeetingListRows(meetings, labels)} hrefBase="/sales/meetings" showReview={false} />
      )}
    </div>
  )
}
