import { notFound } from 'next/navigation'
import RetainerForm from '@/components/os/RetainerForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getWorkstreams } from '@/lib/db/workstreams'
import { loadRetainer } from '@/lib/retainers/data'
import { loadRetainerLinkNames } from '@/lib/retainers/links'
import { listPackages } from '@/lib/retainers/packages'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Edit retainer' }

export default async function EditRetainerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const retainer = await loadRetainer(id, supabase).catch(() => null)
  if (!retainer) notFound()
  const [accounts, contacts, workstreams, packages, names] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    listPackages(supabase),
    loadRetainerLinkNames(supabase, retainer).catch(() => ({ engagement: null, project: null })),
  ])
  return (
    <RetainerForm
      accounts={accounts}
      contacts={contacts}
      workstreams={workstreams}
      packages={packages}
      initial={retainer}
      initialEngagement={names.engagement}
      initialProject={names.project}
    />
  )
}
