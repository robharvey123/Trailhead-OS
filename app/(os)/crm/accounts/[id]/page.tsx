import { notFound } from 'next/navigation'
import AccountDetailClient from '@/components/os/AccountDetailClient'
import { getAccountById } from '@/lib/db/accounts'
import { getAccountMoney } from '@/lib/db/account-money'
import { getActivities } from '@/lib/db/activities'
import { listProjectsByAccount } from '@/lib/db/projects'
import { listEngagements } from '@/lib/db/engagements'
import { getWorkstreams } from '@/lib/db/workstreams'
import { listMeetingNotesForAccount } from '@/lib/db/meeting-notes'
import { listMeetingsForAccount } from '@/lib/db/meetings'
import { listConversationsForAccount, withMessages } from '@/lib/db/whatsapp'
import { listTimeEntries } from '@/lib/db/timesheet'
import { tagsForAccount } from '@/lib/db/tags'
import { listThreads } from '@/lib/db/inbox'
import { getCompanySettings } from '@/lib/company-settings'
import { mockupFontVars } from '@/lib/fonts'
import { createClient } from '@/lib/supabase/server'
import { driveConfigured } from '@/lib/google/drive'
import { canSendWhatsApp, linkedInBridgeLive } from '@/lib/messaging/accounts'
import { wahaConfigured } from '@/lib/messaging/waha/client'
import type { SupabaseClient } from '@supabase/supabase-js'

export const metadata = { title: 'Account' }

export default async function AccountDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const [account, workstreams, projects, activities, timeEntries, tags, emailThreads, meetingNotes, meetings, whatsappConversations, engagements, whatsAppLive] =
    await Promise.all([
      getAccountById(id, supabase).catch(() => null),
      getWorkstreams(supabase).catch(() => []),
      listProjectsByAccount(id, supabase).catch(() => []),
      getActivities({ account_id: id }, supabase).catch(() => []),
      listTimeEntries({ account_id: id, limit: 200 }, supabase).catch(() => []),
      tagsForAccount(id, supabase).catch(() => []),
      listThreads({ accountId: id }, supabase).catch(() => []),
      listMeetingNotesForAccount(id, supabase).catch(() => []),
      listMeetingsForAccount(id, supabase).catch(() => []),
      listConversationsForAccount(id, supabase).then((c) => withMessages(c, { includeDrafts: true, limit: 500 }, supabase)).catch(() => []),
      listEngagements({ accountId: id }, supabase).catch(() => []),
      Promise.all([
        wahaConfigured() ? canSendWhatsApp(supabase as unknown as SupabaseClient).catch(() => false) : false,
        linkedInBridgeLive(supabase as unknown as SupabaseClient).catch(() => false),
      ]).then(([wa, li]) => wa || li),
    ])
  const [settings, money] = await Promise.all([
    getCompanySettings(supabase).catch(() => null),
    getAccountMoney(id, { engagementIds: engagements.map((e) => e.id), projectIds: projects.map((p) => p.id) }, supabase).catch(() => null),
  ])

  if (!account) {
    notFound()
  }

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <AccountDetailClient
        initialAccount={account}
        workstreams={workstreams}
        projects={projects}
        initialActivities={activities}
        timeEntries={timeEntries}
        tags={tags}
        emailThreads={emailThreads}
        meetingNotes={meetingNotes}
        meetings={meetings}
        whatsappConversations={whatsappConversations}
        whatsAppLive={whatsAppLive}
        money={money}
        engagements={engagements.map((e) => ({ id: e.id, name: e.name, status: e.status, code: e.code ?? null }))}
        driveEnabled={driveConfigured()}
        selfEmail={user?.email ?? ''}
        signature={settings?.email_signature ?? ''}
      />
    </div>
  )
}
