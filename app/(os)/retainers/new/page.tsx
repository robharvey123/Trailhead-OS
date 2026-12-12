import RetainerForm from '@/components/os/RetainerForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getWorkstreams } from '@/lib/db/workstreams'
import { loadRetainerLinkNames, resolveRetainerLinks } from '@/lib/retainers/links'
import { listPackages } from '@/lib/retainers/packages'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'New retainer' }

const UUID = /^[0-9a-f-]{36}$/i

export default async function NewRetainerPage({ searchParams }: { searchParams?: Promise<{ engagement_id?: string; project_id?: string }> }) {
  const params = searchParams ? await searchParams : {}
  const supabase = await createClient()
  // "New retainer" from an engagement or project page arrives already linked.
  const links = await resolveRetainerLinks(supabase, {
    engagement_id: params.engagement_id && UUID.test(params.engagement_id) ? params.engagement_id : null,
    project_id: params.project_id && UUID.test(params.project_id) ? params.project_id : null,
  })
  const [accounts, contacts, workstreams, packages, names] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    listPackages(supabase),
    loadRetainerLinkNames(supabase, links).catch(() => ({ engagement: null, project: null })),
  ])
  return (
    <RetainerForm
      accounts={accounts}
      contacts={contacts}
      workstreams={workstreams}
      packages={packages}
      initialEngagement={names.engagement}
      initialProject={names.project}
    />
  )
}
