import RetainerForm from '@/components/os/RetainerForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getWorkstreams } from '@/lib/db/workstreams'
import { listPackages } from '@/lib/retainers/packages'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'New retainer' }

export default async function NewRetainerPage() {
  const supabase = await createClient()
  const [accounts, contacts, workstreams, packages] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    listPackages(supabase),
  ])
  return <RetainerForm accounts={accounts} contacts={contacts} workstreams={workstreams} packages={packages} />
}
