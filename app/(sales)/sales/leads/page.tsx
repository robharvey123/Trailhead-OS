import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { canUse, getAccessFor } from '@/lib/auth/access'
import { loadLeadInbox } from '@/lib/leads/actions-core'
import LeadInboxClient from '@/components/os/crm/LeadInboxClient'
import { approveLeadAction, assignLeadAction, setProductLeadOwnerAction, dismissLeadAction, reEnrichLeadAction, restoreLeadAction, scanNowAction } from './actions'

export const metadata = { title: 'Leads' }
export const dynamic = 'force-dynamic'

export default async function SalesLeadsPage({ searchParams }: { searchParams: Promise<{ product?: string; lead?: string }> }) {
  const sp = await searchParams
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase).catch(() => null)
  if (!profile) redirect('/login?next=/sales/leads')
  const access = await getAccessFor(supabase, profile.id, profile.role)
  if (!canUse(access.modules, 'enquiries', 'edit')) redirect('/sales/dashboard')
  const loaded = await loadLeadInbox()
  const data = access.isSeat ? { ...loaded, products: access.products.map((p) => ({ slug: p.slug, label: p.label })) } : loaded
  return (
    <LeadInboxClient
      data={data}
      contactHref="/sales/contacts"
      initialProduct={sp.product ?? null}
      focusLeadId={sp.lead ?? null}
      actions={{ approve: approveLeadAction, assign: assignLeadAction, setOwner: setProductLeadOwnerAction, dismiss: dismissLeadAction, restore: restoreLeadAction, reEnrich: reEnrichLeadAction, scanNow: scanNowAction }}
    />
  )
}
