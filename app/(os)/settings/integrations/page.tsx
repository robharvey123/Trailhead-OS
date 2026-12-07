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

  let freeAgent: Awaited<ReturnType<typeof getFreeAgentStatus>> | null = null
  let revolut: Status | null = null
  let stripe: Status | null = null
  let directDebit: Status | null = null
  if (isAdmin) {
    const [fa, rv, st] = await Promise.all([getFreeAgentStatus().catch(() => null), getRevolutStatus().catch(() => null), stripeStatus()])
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
