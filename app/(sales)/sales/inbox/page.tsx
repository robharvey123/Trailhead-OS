import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { listThreads } from '@/lib/db/inbox'
import { getCurrentProfile, roleIsSeat } from '@/lib/auth/roles'
import { getMailboxTokenFor } from '@/lib/google/mailbox'
import InboxClient from '@/components/os/inbox/InboxClient'

export const metadata = { title: 'Inbox' }
export const dynamic = 'force-dynamic'

/**
 * A seat's own Gmail. Private: only their mailbox, by mailbox_user_id (RLS
 * also stops anyone else's unlinked mail reaching them).
 */
export default async function SeatInboxPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login?next=/sales/inbox')
  const isSeat = roleIsSeat(profile.role)
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const [token, threads, contactsRes] = await Promise.all([
    getMailboxTokenFor(profile.id, isSeat),
    listThreads({ folder: 'all', mailboxUserId: profile.id, includeShared: !isSeat }, supabase).catch(() => []),
    supabase.from('contacts').select('id, name, email, account_id').not('email', 'is', null),
  ])

  return (
    <InboxClient
      seat
      initialThreads={threads}
      accounts={[]}
      contacts={(contactsRes.data ?? []) as Array<{ id: string; name: string; email: string | null; account_id: string | null }>}
      connected={Boolean(token)}
      selfEmail={token?.email ?? user?.email ?? ''}
      selfEmails={Array.from(new Set([user?.email, token?.email].filter((e): e is string => Boolean(e))))}
      signature=""
      syncStatus={{
        syncedAt: token?.gmail_synced_at ?? null,
        error: token?.gmail_sync_error ?? null,
        needsReconnect: Boolean(token?.needs_reconnect),
      }}
    />
  )
}
