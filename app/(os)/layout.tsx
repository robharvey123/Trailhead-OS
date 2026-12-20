import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import OsShell from '@/components/os/OsShell'
import { getCurrentProfile } from '@/lib/auth/roles'
import { getUnreadTaskCount, getUnreadMailCount } from '@/lib/notifications/unread'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

// Every OS page sets a short `title`; this template names the product. `absolute`
// on the default stops the root layout appending the marketing site's name.
// The OS is private, so it is kept out of search indexes.
export const metadata: Metadata = {
  title: { template: '%s | Trailhead OS', absolute: 'Trailhead OS' },
  robots: { index: false, follow: false },
}

export default async function OsLayout({
  children,
}: {
  children: ReactNode
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // These four badge counts are independent of each other. Awaiting them in
  // series put ~4 round-trips on the critical path of every OS navigation,
  // because this is the layout. They now run concurrently.
  //
  // `null` means "this query failed" and is rendered as a warning glyph, not a
  // zero — a broken Gmail token used to make the Inbox badge read 0, which is
  // indistinguishable from an empty inbox.
  const settled = (result: PromiseSettledResult<number>): number | null =>
    result.status === 'fulfilled' ? result.value : null

  // Fetched once: the badge count below and the owner-only Build link both need it.
  const profilePromise = getCurrentProfile(supabase)

  const [
    taskResult,
    mailResult,
    enquiryResult,
    quoteResult,
    leadResult,
    agentApprovalResult,
  ] = await Promise.allSettled([
    (async () => {
      const profile = await profilePromise
      if (!profile?.person_id) return 0
      return getUnreadTaskCount(profile.person_id, supabase)
    })(),
    getUnreadMailCount(supabase, user.id),
    (async () => {
      const { count, error } = await supabase
        .from('enquiries')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'new')
      if (error) throw error
      return count ?? 0
    })(),
    (async () => {
      const { count, error } = await supabase
        .from('quotes')
        .select('id', { count: 'exact', head: true })
        .is('deleted_at', null)
        .in('status', ['draft', 'review'])
      if (error) throw error
      return count ?? 0
    })(),
    (async () => {
      // Fails (and shows no badge) until the lead inbox SQL has been run.
      const { count, error } = await supabase
        .from('lead_candidates')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
      if (error) return 0
      return count ?? 0
    })(),
    (async () => {
      // Pending agent approvals. Fresh on every navigation (never older than
      // the page). Shows nothing until the agent control plane SQL has run.
      const { count, error } = await supabase
        .from('agent_actions')
        .select('id', { count: 'exact', head: true })
        .eq('approval_status', 'pending')
      if (error) return 0
      return count ?? 0
    })(),
  ])

  const isOwner = (await profilePromise.catch(() => null))?.role === 'owner'
  const unreadTaskCount = settled(taskResult)
  const unreadMailCount = settled(mailResult)
  const newEnquiryCount = settled(enquiryResult)
  const activeQuoteCount = settled(quoteResult)
  const newLeadCount = settled(leadResult)
  const pendingAgentApprovals = settled(agentApprovalResult)

  return (
    <OsShell
      newEnquiryCount={newEnquiryCount}
      activeQuoteCount={activeQuoteCount}
      unreadTaskCount={unreadTaskCount}
      unreadMailCount={unreadMailCount}
      newLeadCount={newLeadCount}
      pendingAgentApprovals={pendingAgentApprovals}
      userId={user.id}
      isOwner={isOwner}
    >
      {children}
    </OsShell>
  )
}
