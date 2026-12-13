import { listPackages } from '@/lib/retainers/packages'
import QuoteForm from '@/components/os/QuoteForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getProjectById, getProjects } from '@/lib/db/projects'
import { loadRetainerLinkNames, resolveRetainerLinks } from '@/lib/retainers/links'
import type { ProjectPhase } from '@/lib/types'
import { getWorkstreams } from '@/lib/db/workstreams'
import { createClient } from '@/lib/supabase/server'
import { getCompanySettings } from '@/lib/company-settings'

export const metadata = { title: 'New quote' }

function mapProjectPhasesToScope(phases: ProjectPhase[] | undefined) {
  return (phases ?? []).map((phase) => ({
    phase: phase.name,
    description: phase.description ?? 'Details to be confirmed.',
    deliverables: [],
    duration:
      phase.start_date && phase.end_date
        ? `${phase.start_date} to ${phase.end_date}`
        : 'TBC',
  }))
}

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams?: Promise<{
    account_id?: string
    enquiry_id?: string
    pricing_tier_id?: string
    project_id?: string
    engagement_id?: string
  }>
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const selectedProjectId = resolvedSearchParams?.project_id ?? ''
  const engagementParam = resolvedSearchParams?.engagement_id ?? ''
  const [accounts, contacts, workstreams, projects, selectedProject, companySettings] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    getProjects({}, supabase).catch(() => []),
    selectedProjectId ? getProjectById(selectedProjectId, supabase).catch(() => null) : Promise.resolve(null),
    getCompanySettings(supabase).catch(() => null),
  ])
  // "New proposal" from an engagement, or a project under one, starts linked to it.
  const links = await resolveRetainerLinks(supabase, {
    engagement_id: /^[0-9a-f-]{36}$/i.test(engagementParam) ? engagementParam : null,
    project_id: selectedProject?.id ?? null,
  }).catch(() => ({ engagement_id: null, project_id: null }))
  const { engagement: initialEngagement } = await loadRetainerLinkNames(supabase, { engagement_id: links.engagement_id }).catch(() => ({ engagement: null }))

  return (
    <QuoteForm
      accounts={accounts}
      contacts={contacts}
      workstreams={workstreams}
      projects={projects}
      companySettings={companySettings}
      packages={await listPackages(supabase)}
      initialAccountId={resolvedSearchParams?.account_id ?? ''}
      initialEnquiryId={resolvedSearchParams?.enquiry_id ?? ''}
      initialPricingTierId={resolvedSearchParams?.pricing_tier_id ?? ''}
      initialProjectId={selectedProjectId}
      initialEngagement={initialEngagement}
      initialProjectScope={mapProjectPhasesToScope(selectedProject?.phases)}
    />
  )
}
