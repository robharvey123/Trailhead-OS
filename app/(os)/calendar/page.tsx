import CalendarClient from '@/components/os/CalendarClientLazy'
import { getContacts } from '@/lib/db/contacts'
import { getProjects } from '@/lib/db/projects'
import { getWorkstreams } from '@/lib/db/workstreams'
import { listEngagements } from '@/lib/db/engagements'
import { createClient } from '@/lib/supabase/server'
import { googleCalendarSyncStatus, type GoogleSyncTokenFields } from '@/lib/sync-status'

export const metadata = { title: 'Calendar' }

export default async function CalendarPage() {
  const supabase = await createClient()
  const [workstreams, contacts, projects, accountsResult, engagementRows, googleTokenResult, feedsResult] = await Promise.all([
    getWorkstreams(supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getProjects({}, supabase).catch(() => []),
    supabase.from('accounts').select('id, name').eq('record_type', 'sales').order('name'),
    listEngagements({ excludeTerminal: true }, supabase).catch(() => []),
    (async () => {
      try {
        // Every connected account, with the columns that say whether its sync
        // is healthy. The header's "Last synced" line is built from these.
        return await supabase
          .from('google_tokens')
          .select('id, needs_reconnect, auth_error, last_calendar_sync_at, created_at')
          .order('created_at')
      } catch {
        return { data: null }
      }
    })(),
    (async () => {
      try {
        return await supabase.from('calendar_feeds').select('id, name, colour').order('name')
      } catch {
        return { data: [] }
      }
    })(),
  ])

  const googleTokens = (googleTokenResult.data ?? []) as GoogleSyncTokenFields[]

  return (
    <CalendarClient
      workstreams={workstreams}
      contacts={contacts}
      projects={projects}
      accounts={(accountsResult.data ?? []) as Array<{ id: string; name: string }>}
      engagements={engagementRows.map((e) => ({ id: e.id, name: e.name }))}
      googleConnected={googleTokens.length > 0}
      googleSync={googleCalendarSyncStatus(googleTokens)}
      feeds={(feedsResult.data ?? []) as Array<{ id: string; name: string; colour: string | null }>}
    />
  )
}
