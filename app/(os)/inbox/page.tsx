import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { listThreads } from '@/lib/db/inbox'
import { getAccounts } from '@/lib/db/accounts'
import { getAllGoogleTokens } from '@/lib/google/oauth'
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

  const [threads, accounts, tokens, contactsRes, settings] = await Promise.all([
    listThreads({ folder: 'all' }, supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getAllGoogleTokens().catch(() => []),
    supabase.from('contacts').select('id, name, email, account_id').not('email', 'is', null),
    getCompanySettings(supabase).catch(() => null),
  ])

  // Newest token is the mailbox the sync reads (see lib/google/gmail-sync.ts).
  const mailbox = [...tokens].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] as
    | (typeof tokens[number] & { gmail_synced_at?: string | null; gmail_sync_error?: string | null })
    | undefined
  const syncStatus = {
    syncedAt: mailbox?.gmail_synced_at ?? null,
    error: mailbox?.gmail_sync_error ?? null,
    needsReconnect: Boolean(mailbox?.needs_reconnect),
  }

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <InboxClient
        initialThreads={threads}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
        contacts={(contactsRes.data ?? []) as Array<{ id: string; name: string; email: string | null; account_id: string | null }>}
        connected={tokens.length > 0}
        selfEmail={user.email ?? ''}
        selfEmails={Array.from(new Set([user.email, ...tokens.map((t) => t.email)].filter((e): e is string => Boolean(e))))}
        signature={settings?.email_signature ?? ''}
        syncStatus={syncStatus}
      />
    </div>
  )
}
