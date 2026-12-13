import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { listThreads } from '@/lib/db/inbox'
import { getAccounts } from '@/lib/db/accounts'
import { getAllGoogleTokens } from '@/lib/google/oauth'
import { getMailboxTokenFor } from '@/lib/google/mailbox'
import { getCompanySettings } from '@/lib/company-settings'
import { mockupFontVars } from '@/lib/fonts'
import InboxClient from '@/components/os/inbox/InboxClient'

export const metadata = {
  title: 'Inbox',
}

export default async function InboxPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [threads, accounts, tokens, contactsRes, settings, mailbox] = await Promise.all([
    // Your own mailbox only (plus legacy rows with no owner): a seat's mail
    // linked to a contact shows on that contact, not in your Inbox.
    listThreads({ folder: 'all', mailboxUserId: user.id, includeShared: true }, supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getAllGoogleTokens().catch(() => []),
    supabase.from('contacts').select('id, name, email, account_id').not('email', 'is', null),
    getCompanySettings(supabase).catch(() => null),
    getMailboxTokenFor(user.id, false).catch(() => null),
  ])
  const syncStatus = {
    syncedAt: mailbox?.gmail_synced_at ?? null,
    error: mailbox?.gmail_sync_error ?? null,
    needsReconnect: Boolean(mailbox?.needs_reconnect),
  }

  return (
    <div className={`thmock mail-route ${mockupFontVars}`}>
      <InboxClient
        initialThreads={threads}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
        contacts={(contactsRes.data ?? []) as Array<{ id: string; name: string; email: string | null; account_id: string | null }>}
        connected={Boolean(mailbox)}
        selfEmail={user.email ?? ''}
        selfEmails={Array.from(new Set([user.email, ...tokens.map((t) => t.email)].filter((e): e is string => Boolean(e))))}
        signature={settings?.email_signature ?? ''}
        syncStatus={syncStatus}
      />
    </div>
  )
}
