import CoworkActivityPanel, { type CoworkActivityRow } from '@/components/os/CoworkActivityPanel'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard from '@/components/os/settings/SettingsCard'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Cowork activity' }
export const dynamic = 'force-dynamic'

export default async function ActivitySettingsPage() {
  const supabase = await createClient()
  let activity: CoworkActivityRow[] = []
  try {
    const { data } = await supabase
      .from('cowork_activity')
      .select('id, action, entity, entity_id, entity_label, summary, reverted_at, created_at, before')
      .order('created_at', { ascending: false })
      .limit(50)
    activity = (data ?? []) as CoworkActivityRow[]
  } catch {}

  return (
    <div className="space-y-5">
      <SectionHeading slug="activity" />
      <SettingsCard
        title="Last 50 changes"
        description="Every write Claude made through the Cowork API and MCP tools. Invoice status, logged time and milestone gates can be reverted."
      >
        <CoworkActivityPanel activity={activity} />
      </SettingsCard>
    </div>
  )
}
