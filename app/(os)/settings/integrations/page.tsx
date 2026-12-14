import Link from 'next/link'
import FreeAgentSettings from '@/components/os/FreeAgentSettings'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { SettingsPill, type SettingsTone } from '@/components/os/settings/SettingsCard'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { getFreeAgentStatus } from '@/lib/freeagent/client'
import { gocardlessConfigured, gocardlessEnvironment } from '@/lib/gocardless/client'
import { revolutIsSandbox } from '@/lib/revolut/client'
import { getRevolutStatus } from '@/lib/revolut/sync'
import { getStripe } from '@/lib/stripe/client'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import { getDriveStatus, type DriveStatus } from '@/lib/google/drive'
import DriveSettingsActions from '@/components/os/settings/DriveSettingsActions'
import LinkedInSettings from '@/components/os/settings/LinkedInSettings'
import MessagingSettings from '@/components/os/settings/MessagingSettings'
import LinkedInMatchSettings from '@/components/os/settings/LinkedInMatchSettings'
import { linkedInMatchSummary, type LinkedInMatchSummary } from '@/lib/crm/linkedin-connections'
import type { MessagingAccount, MessagingIdentity } from '@/lib/messaging/types'
import { wahaConfigured } from '@/lib/messaging/waha/client'

export const metadata = { title: 'Integrations' }
export const dynamic = 'force-dynamic'

type Status = { tone: SettingsTone; text: string }

async function stripeStatus(): Promise<Status> {
  try {
    await getStripe().balance.retrieve()
    return { tone: 'green', text: 'Connected' }
  } catch {
    return { tone: 'grey', text: 'Not set up' }
  }
}

export default async function IntegrationsSettingsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  const isAdmin = roleIsAdmin(profile?.role)
  const isOwner = profile?.role === 'owner'

  // WhatsApp bridge: owner only (Rob's own chats). RLS on both tables is owner only too.
  let messagingAccounts: MessagingAccount[] = []
  let unmatched: MessagingIdentity[] = []
  let unmatchedLinkedIn: MessagingIdentity[] = []
  const linkedInSuggestions: Record<string, { id: string; name: string }> = {}
  let linkedInMatch: LinkedInMatchSummary | null = null
  if (isOwner) {
    linkedInMatch = await linkedInMatchSummary(createServiceClient() as never).catch(() => null)
    const unmatchedOn = (channel: string) =>
      supabase
        .from('messaging_identities')
        .select('*')
        .eq('channel', channel)
        .is('contact_id', null)
        .eq('ignored', false)
        .order('last_seen_at', { ascending: false, nullsFirst: false })
        .limit(15)
        .then((r) => r.data ?? [], () => [])
    const [acc, ids, liIds] = await Promise.all([
      supabase.from('messaging_accounts').select('*').order('created_at', { ascending: true }).then((r) => r.data ?? [], () => []),
      unmatchedOn('whatsapp'),
      unmatchedOn('linkedin'),
    ])
    messagingAccounts = acc as MessagingAccount[]
    unmatched = ids as MessagingIdentity[]
    unmatchedLinkedIn = liIds as MessagingIdentity[]
    // One-click link when exactly one contact has the same name.
    const names = [...new Set(unmatchedLinkedIn.map((i) => i.display_name?.trim()).filter((n): n is string => !!n))]
    if (names.length) {
      const { data: hits } = await supabase.from('contacts').select('id, name').in('name', names)
      const byName = new Map<string, Array<{ id: string; name: string }>>()
      for (const c of (hits ?? []) as Array<{ id: string; name: string }>) byName.set(c.name.toLowerCase(), [...(byName.get(c.name.toLowerCase()) ?? []), c])
      for (const i of unmatchedLinkedIn) {
        const same = byName.get(i.display_name?.trim().toLowerCase() ?? '')
        if (same?.length === 1) linkedInSuggestions[i.id] = same[0]
      }
    }
  }
  const whatsAppAccounts = messagingAccounts.filter((a) => a.channel === 'whatsapp')
  const linkedInAccount = [...messagingAccounts].reverse().find((a) => a.channel === 'linkedin' && a.provider === 'extension') ?? null
  const linkedInStatus: Status = !linkedInAccount || linkedInAccount.status === 'disconnected'
    ? { tone: 'grey', text: 'Not connected' }
    : linkedInAccount.status === 'connected'
      ? { tone: 'green', text: 'Live' }
      : linkedInAccount.status === 'pending'
        ? { tone: 'grey', text: 'Waiting for extension' }
        : { tone: 'amber', text: 'Needs attention' }
  const liveWhatsApp = whatsAppAccounts.find((a) => a.status !== 'disconnected' && a.status !== 'pending')
  const whatsappStatus: Status = !wahaConfigured()
    ? { tone: 'grey', text: 'Not set up' }
    : !liveWhatsApp
      ? { tone: 'grey', text: 'Not connected' }
      : liveWhatsApp.status === 'connected'
        ? { tone: 'green', text: 'Live' }
        : { tone: 'amber', text: 'Reconnect needed' }

  const [google, microsoft] = await Promise.all([
    supabase.from('google_tokens').select('email, needs_reconnect').then((r) => r.data ?? [], () => []),
    supabase.from('microsoft_tokens').select('email').then((r) => r.data ?? [], () => []),
  ])
  const calendarEmails = [...google.map((g) => g.email as string), ...microsoft.map((m) => m.email as string)].filter(Boolean)
  const needsReconnect = google.some((g) => g.needs_reconnect)
  const calendarStatus: Status = needsReconnect
    ? { tone: 'amber', text: 'Reconnect needed' }
    : calendarEmails.length
      ? { tone: 'green', text: `${calendarEmails.length} connected` }
      : { tone: 'grey', text: 'Not connected' }

  let drive: DriveStatus | null = null
  let legacyUploads = 0
  let driveFolders = 0
  let freeAgent: Awaited<ReturnType<typeof getFreeAgentStatus>> | null = null
  let revolut: Status | null = null
  let stripe: Status | null = null
  let directDebit: Status | null = null
  if (isAdmin) {
    const service = createServiceClient()
    const [fa, rv, st, dr, legacy, folders] = await Promise.all([
      getFreeAgentStatus().catch(() => null),
      getRevolutStatus().catch(() => null),
      stripeStatus(),
      getDriveStatus().catch((err): DriveStatus => ({ state: 'error', message: err instanceof Error ? err.message : 'Drive check failed', serviceAccount: null, sharedDriveId: null })),
      service.from('engagement_documents').select('id', { count: 'exact', head: true }).not('file_path', 'is', null).is('drive_file_id', null).eq('upload_state', 'live').then((r) => r.count ?? 0, () => 0),
      service.from('drive_folders').select('id', { count: 'exact', head: true }).in('entity_type', ['engagement', 'project']).then((r) => r.count ?? 0, () => 0),
    ])
    drive = dr
    legacyUploads = legacy
    driveFolders = folders
    freeAgent = fa
    stripe = st
    revolut = !rv?.configured
      ? { tone: 'grey', text: 'Not set up' }
      : rv.lastSyncError
        ? { tone: 'amber', text: 'Sync failing' }
        : { tone: 'green', text: revolutIsSandbox() ? 'Connected (sandbox)' : 'Connected' }
    directDebit = !gocardlessConfigured()
      ? { tone: 'grey', text: 'Not set up' }
      : gocardlessEnvironment() === 'live'
        ? { tone: 'green', text: 'Live' }
        : { tone: 'amber', text: 'Sandbox' }
  }

  return (
    <div className="space-y-5">
      <SectionHeading slug="integrations" />

      <SettingsCard
        title="Calendars"
        description={
          calendarEmails.length
            ? `Syncing ${calendarEmails.join(', ')}. Add Apple or Outlook feeds and per-workstream subscription links on the calendar page.`
            : 'Connect Google or Outlook to see meetings beside your tasks, and subscribe to your Trailhead calendar from any app.'
        }
        status={<SettingsPill tone={calendarStatus.tone}>{calendarStatus.text}</SettingsPill>}
        actions={
          <Link href="/calendar/integrations" className="btn btn-secondary btn-sm">
            Manage calendars
          </Link>
        }
      />

      {isOwner ? (
        <SettingsCard
          id="whatsapp"
          title="WhatsApp"
          description="Your WhatsApp chats with CRM contacts file themselves into each contact's Activity, matched by phone number. Runs on your own free WAHA server as a linked device, like WhatsApp Web. Only you can see these messages."
          status={<SettingsPill tone={whatsappStatus.tone}>{whatsappStatus.text}</SettingsPill>}
        >
          <MessagingSettings
            configured={wahaConfigured()}
            accounts={whatsAppAccounts}
            unmatched={unmatched}
          />
        </SettingsCard>
      ) : null}

      {isOwner ? (
        <SettingsCard
          id="linkedin"
          title="LinkedIn"
          description="Your LinkedIn messages with CRM contacts file themselves into each contact's Activity, matched by LinkedIn profile. A private extension in your own Chrome reads your inbox every few minutes, signed in as you, from your own computer. Only you can see these messages."
          status={<SettingsPill tone={linkedInStatus.tone}>{linkedInStatus.text}</SettingsPill>}
        >
          <LinkedInSettings account={linkedInAccount} unmatched={unmatchedLinkedIn} suggestions={linkedInSuggestions} />
          {linkedInMatch ? (
            <LinkedInMatchSettings
              summary={linkedInMatch}
              live={!!linkedInAccount && linkedInAccount.status === 'connected'}
              state={(linkedInAccount?.sync_state ?? {}) as { connections_synced_at?: string | null; connections_seen_at?: string | null; connections_requested_at?: string | null }}
            />
          ) : null}
        </SettingsCard>
      ) : null}

      {isAdmin && drive ? (
        <SettingsCard
          title="Google Drive"
          description={
            drive.state === 'ready'
              ? `Engagement and project files save to the ${drive.driveName} Shared Drive, in Clients > Account > Engagement > Project. ${driveFolders} record folder${driveFolders === 1 ? '' : 's'} so far; new records get one automatically.`
              : drive.state === 'error'
                ? `Drive is set up but not reachable: ${drive.message}`
                : 'Store engagement and project files in a Trailhead Shared Drive. Add GOOGLE_DRIVE_SERVICE_ACCOUNT and GOOGLE_DRIVE_SHARED_DRIVE_ID in Vercel, then add the service account to the Shared Drive as a Content manager.'
          }
          status={
            <SettingsPill tone={drive.state === 'ready' ? 'green' : drive.state === 'error' ? 'amber' : 'grey'}>
              {drive.state === 'ready' ? 'Connected' : drive.state === 'error' ? 'Check access' : 'Not set up'}
            </SettingsPill>
          }
          actions={
            drive.state === 'ready' ? (
              <a href={drive.driveUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                Open Shared Drive
              </a>
            ) : null
          }
        >
          {drive.state === 'ready' ? (
            <DriveSettingsActions ready legacyCount={legacyUploads} />
          ) : drive.serviceAccount ? (
            <p className="text-xs text-[color:var(--text-3)]">Service account: {drive.serviceAccount}</p>
          ) : null}
        </SettingsCard>
      ) : null}

      {isAdmin && revolut ? (
        <SettingsCard
          title="Revolut Business"
          description="Bank feed, invoice matching and card payments."
          status={<SettingsPill tone={revolut.tone}>{revolut.text}</SettingsPill>}
          actions={
            <Link href="/settings/banking" className="btn btn-secondary btn-sm">
              Banking settings
            </Link>
          }
        />
      ) : null}

      {isAdmin && directDebit ? (
        <SettingsCard
          title="GoCardless"
          description="Collects monthly retainers by Direct Debit. Credentials live in Vercel."
          status={<SettingsPill tone={directDebit.tone}>{directDebit.text}</SettingsPill>}
          actions={
            <Link href="/retainers" className="btn btn-secondary btn-sm">
              Retainers
            </Link>
          }
        />
      ) : null}

      {isAdmin && freeAgent ? (
        <SettingsCard
          title="FreeAgent"
          description="Pushes Trailhead OS invoices into FreeAgent as drafts while Books takes over."
          status={
            <SettingsPill tone={freeAgent.connected ? 'green' : freeAgent.configured ? 'amber' : 'grey'}>
              {freeAgent.connected ? 'Connected' : freeAgent.configured ? 'Not connected' : 'Not set up'}
            </SettingsPill>
          }
        >
          <FreeAgentSettings connected={freeAgent.connected} connectedAt={freeAgent.connectedAt} configured={freeAgent.configured} />
        </SettingsCard>
      ) : null}

      {isAdmin && stripe ? (
        <SettingsCard
          title="Stripe"
          description="Stripe payment links on invoices. Keys live in Vercel."
          status={<SettingsPill tone={stripe.tone}>{stripe.text}</SettingsPill>}
        />
      ) : null}
    </div>
  )
}
