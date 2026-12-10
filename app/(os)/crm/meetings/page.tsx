import { mockupFontVars } from '@/lib/fonts'
import { createClient } from '@/lib/supabase/server'
import { listMeetings } from '@/lib/db/meetings'
import { toMeetingListRows } from '@/lib/meetings/list-rows'
import SyncGranolaButton from '@/components/os/SyncGranolaButton'
import MeetingsListClient from '@/components/os/meetings/MeetingsListClient'
import PageHeader from '@/components/ui/PageHeader'

export const metadata = {
  title: 'Meetings',
}

export default async function MeetingsPage() {
  const supabase = await createClient()
  const [meetings, { data: products }] = await Promise.all([
    listMeetings(supabase).catch(() => []),
    supabase.from('team_products').select('slug, label'),
  ])
  const areaLabels = new Map(((products ?? []) as Array<{ slug: string; label: string }>).map((p) => [p.slug, p.label]))

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <div className="space-y-6">
        <PageHeader
          title="Meetings"
          description="Calls from Google Meet, notes from Trailhead Notes and Granola, filed to accounts, contacts, engagements and projects."
          actions={<SyncGranolaButton />}
        />

        {meetings.length === 0 ? (
          <div className="rounded-card border border-dashed border-[var(--border)] px-6 py-16 text-center text-sm text-[var(--text-2)]">
            No meetings yet. Google Meet calls land here after they end, as do enhanced notes from Trailhead Notes. Hit “Sync now” to pull the last 30 days.
          </div>
        ) : (
          <MeetingsListClient meetings={toMeetingListRows(meetings, areaLabels)} />
        )}
      </div>
    </div>
  )
}
