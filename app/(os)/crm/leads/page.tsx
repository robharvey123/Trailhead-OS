import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { loadLeadInbox } from '@/lib/leads/actions-core'
import LeadInboxClient from '@/components/os/crm/LeadInboxClient'
import { approveLeadAction, assignLeadAction, setProductLeadOwnerAction, dismissLeadAction, reEnrichLeadAction, restoreLeadAction, scanNowAction } from './actions'

export const metadata = { title: 'Leads' }
export const dynamic = 'force-dynamic'

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ product?: string; lead?: string }> }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const data = await loadLeadInbox()
  return (
    <LeadInboxClient
      data={data}
      contactHref="/crm/contacts"
      initialProduct={sp.product ?? null}
      focusLeadId={sp.lead ?? null}
      actions={{ approve: approveLeadAction, assign: assignLeadAction, setOwner: setProductLeadOwnerAction, dismiss: dismissLeadAction, restore: restoreLeadAction, reEnrich: reEnrichLeadAction, scanNow: scanNowAction }}
    />
  )
}
