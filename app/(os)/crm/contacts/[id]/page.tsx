import { notFound } from 'next/navigation'
import ContactDetailClient from '@/components/os/ContactDetailClient'
import { getAccounts } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { listMeetingNotesForContact } from '@/lib/db/meeting-notes'
import { listMeetingsForAccount, listMeetingsForContact } from '@/lib/db/meetings'
import { listConversationsForContact, withMessages } from '@/lib/db/whatsapp'
import { listThreads } from '@/lib/db/inbox'
import { getCompanySettings } from '@/lib/company-settings'
import { listProjectsByContact, listProjectsByAccount } from '@/lib/db/projects'
import { listEngagements } from '@/lib/db/engagements'
import { driveConfigured } from '@/lib/google/drive'
import { getQuotes } from '@/lib/db/quotes'
import { listLinkedTasks } from '@/lib/db/engagement-tasks'
import { getWorkstreams } from '@/lib/db/workstreams'
import { createClient } from '@/lib/supabase/server'
import { getPhoneCallPolicy } from '@/lib/calls/phone-policy'
import { canSendWhatsApp, linkedInBridgeLive } from '@/lib/messaging/accounts'
import { wahaConfigured } from '@/lib/messaging/waha/client'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Workstream } from '@/lib/types'

export const metadata = { title: 'Contact' }

export default async function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const enquiryPromise = supabase
    .from('enquiries')
    .select('id')
    .eq('converted_contact_id', id)
    .maybeSingle()
  const touchpointsPromise = supabase
    .from('touchpoints')
    .select('*')
    .eq('contact_id', id)
    .order('occurred_at', { ascending: false })
    .order('created_at', { ascending: false })

  const [contact, workstreams, accounts, linkedTasks, enquiryResult, touchpointsResult, projects, quotes, meetingNotes, meetings, whatsappConversations, emailThreads, companySettings, userResult, phonePolicy, whatsAppSend, linkedInLive] = await Promise.all([
    getContactById(id, supabase).catch(() => null),
    getWorkstreams(supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    listLinkedTasks({ contactId: id }, supabase).catch(() => []),
    enquiryPromise,
    touchpointsPromise,
    listProjectsByContact(id, supabase).catch(() => []),
    getQuotes({ contact_id: id }, supabase).catch(() => []),
    listMeetingNotesForContact(id, supabase).catch(() => []),
    listMeetingsForContact(id, supabase).catch(() => []),
    listConversationsForContact(id, supabase).then((c) => withMessages(c, { includeDrafts: true, limit: 500 }, supabase)).catch(() => []),
    listThreads({ contactId: id }, supabase).catch(() => []),
    getCompanySettings(supabase).catch(() => null),
    supabase.auth.getUser(),
    getPhoneCallPolicy(supabase as unknown as SupabaseClient, id),
    wahaConfigured() ? canSendWhatsApp(supabase as unknown as SupabaseClient).catch(() => false) : false,
    linkedInBridgeLive(supabase as unknown as SupabaseClient).catch(() => false),
  ])

  if (!contact) {
    notFound()
  }

  // A contact belongs to an account, so the account's engagements and projects
  // surface here automatically — alongside any project linked directly to the
  // contact. Fetched after the contact so we know its account.
  const accountId = contact.account_id
  const [accountEngagements, accountProjects, accountMeetings] = await Promise.all([
    accountId ? listEngagements({ accountId }, supabase).catch(() => []) : [],
    accountId ? listProjectsByAccount(accountId, supabase).catch(() => []) : [],
    accountId ? listMeetingsForAccount(accountId, supabase).catch(() => []) : [],
  ])
  // A meeting filed to the account with no people picked (a Trailhead Notes
  // recording often has no attendee list) would otherwise show on no contact
  // page. Those join this contact's feed, marked "via account". Meetings that
  // name other people at the account stay on their pages.
  const directMeetingIds = new Set(meetings.map((m) => m.id))
  const feedMeetings = [
    ...meetings,
    ...accountMeetings
      .filter((m) => !directMeetingIds.has(m.id) && m.contactIds.length === 0)
      .map((m) => ({ ...m, link: 'account' as const })),
  ]
  // Merge explicit (contact-linked) + account projects, dedup by id, explicit first.
  const projectsById = new Map<string, (typeof projects)[number]>()
  for (const p of [...projects, ...accountProjects]) if (!projectsById.has(p.id)) projectsById.set(p.id, p)
  const allProjects = [...projectsById.values()]
  const linkedProjectIds = new Set(projects.map((p) => p.id))

  const workstream =
    workstreams.find((item: Workstream) => item.id === contact.workstream_id) ?? null
  const account = accounts.find((item) => item.id === contact.account_id) ?? null

  return (
    <ContactDetailClient
      initialContact={{ ...contact, workstream, account }}
      workstreams={workstreams}
      accounts={accounts}
      linkedTasks={linkedTasks}
      linkedQuotes={quotes}
      sourceEnquiryId={enquiryResult.data?.id ?? null}
      initialTouchpoints={touchpointsResult.data ?? []}
      phonePolicy={phonePolicy}
      canWhatsApp={whatsAppSend}
      chatSync={whatsAppSend || linkedInLive}
      meetingNotes={meetingNotes}
      meetings={feedMeetings}
      whatsappConversations={whatsappConversations}
      emailThreads={emailThreads}
      selfEmail={userResult.data.user?.email ?? ''}
      signature={companySettings?.email_signature ?? ''}
      projects={allProjects}
      linkedProjectIds={[...linkedProjectIds]}
      driveEnabled={driveConfigured()}
      engagements={accountEngagements.map((e) => ({
        id: e.id,
        name: e.name,
        status: e.status,
        code: e.code ?? null,
        end_client_name: e.end_client?.name ?? null,
      }))}
    />
  )
}
