import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { getVerifiedSendingDomains } from '@/lib/sales/sender'
import PageHeader from '@/components/ui/PageHeader'
import { SenderIdentityForm, SendingDomainsForm } from './SettingsForms'
import { getTokenForUser } from '@/lib/google/mailbox'
import NotificationsSettings from '@/components/notifications/NotificationsSettings'
import { resolveNotificationSettings } from '@/lib/push/categories'

export const metadata = { title: 'Settings | Sales' }
export const dynamic = 'force-dynamic'

const GOOGLE_MESSAGES: Record<string, { tone: 'ok' | 'bad'; text: string }> = {
  connected: { tone: 'ok', text: 'Google connected. Your mail and calendar start syncing within five minutes.' },
  disconnected: { tone: 'ok', text: 'Google disconnected. Mail already synced stays in your Inbox.' },
  wrong_account: { tone: 'bad', text: 'That Google account is not yours. Sign in to Google with the address you use for Trailhead OS and try again.' },
  taken: { tone: 'bad', text: 'That Google account is already connected to someone else.' },
  error: { tone: 'bad', text: 'Google did not connect. Try again, and tick every permission Google asks for.' },
}

export default async function SalesSettingsPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const { google: googleStatus } = await searchParams
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase).catch(() => null)
  const isAdmin = roleIsAdmin(profile?.role)
  const [{ data: identity }, domains, token] = await Promise.all([
    supabase.from('user_sender_identities').select('from_name, from_email, reply_to').eq('user_id', profile?.id ?? '').maybeSingle(),
    getVerifiedSendingDomains(createAdminClient()),
    profile ? getTokenForUser(profile.id) : Promise.resolve(null),
  ])
  const notice = googleStatus ? GOOGLE_MESSAGES[googleStatus] : undefined
  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Your Google account, notifications, and the address your one-to-one follow-up emails come from."
      />
      {notice ? (
        <p role="status" className={`rounded-control border px-3 py-2 text-sm ${notice.tone === 'ok' ? 'border-[var(--green-strong,#15803d)] text-[color:var(--green-strong,#15803d)]' : 'border-[var(--red-strong)] text-[color:var(--red-strong)]'}`}>
          {notice.text}
        </p>
      ) : null}
      <section className="panel p-4" aria-labelledby="google-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="google-title" className="text-sm font-semibold">Google account</h2>
            {token ? (
              <p className="mt-1 text-sm text-[color:var(--text-2)]">
                Connected as <span className="font-medium text-[color:var(--text)]">{token.email}</span>.
                {token.needs_reconnect ? ' Google has stopped letting us in: reconnect to start syncing again.' : ' Your Inbox and Calendar here are your own; nobody else sees your mail unless it is linked to a contact they can see.'}
              </p>
            ) : (
              <p className="mt-1 text-sm text-[color:var(--text-2)]">
                Connect your Trailhead Google account to use Inbox and Calendar here. Your mail stays private to you; an email linked to a contact also shows on that contact.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {token ? (
              <>
                {token.needs_reconnect ? <a className="btn btn-primary btn-sm" href="/api/auth/google">Reconnect</a> : null}
                <form action="/api/auth/google/disconnect" method="post">
                  <button className="btn btn-ghost btn-sm" type="submit">Disconnect</button>
                </form>
              </>
            ) : (
              <a className="btn btn-primary btn-sm" href="/api/auth/google">Connect Google</a>
            )}
          </div>
        </div>
      </section>
      {profile ? (
        <section className="panel p-4" aria-labelledby="notify-title">
          <h2 id="notify-title" className="mb-1 text-sm font-semibold">Notifications</h2>
          <p className="mb-3 text-xs text-[color:var(--text-3)]">Push alerts on your phone or computer. Turn them on for each device, then pick what you want.</p>
          <NotificationsSettings initialSettings={resolveNotificationSettings(profile.notification_settings)} isAdmin={isAdmin} />
        </section>
      ) : null}
      <section className="panel p-4" aria-labelledby="sender-title">
        <h2 id="sender-title" className="mb-1 text-sm font-semibold">Your sender identity</h2>
        <p className="mb-3 text-xs text-[color:var(--text-3)]">For follow-up emails sent from the call queue. Campaign emails are unchanged.</p>
        <SenderIdentityForm initial={{ fromName: identity?.from_name ?? '', fromEmail: identity?.from_email ?? '', replyTo: identity?.reply_to ?? '' }} />
        <p className="mt-3 text-xs text-[color:var(--text-3)]">Allowed domains: {domains.length ? domains.join(', ') : 'none yet'}.</p>
      </section>
      {isAdmin ? (
        <section className="panel p-4" aria-labelledby="domains-title">
          <h2 id="domains-title" className="mb-3 text-sm font-semibold">Sending domains (owner only)</h2>
          <SendingDomainsForm initial={domains} />
        </section>
      ) : null}
    </div>
  )
}
