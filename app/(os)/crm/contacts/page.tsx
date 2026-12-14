import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { mockupFontVars } from '@/lib/fonts'
import { createClient } from '@/lib/supabase/server'
import { visibilityFromMetadata } from '@/lib/crm/table-columns'
import { getLastTouched } from '@/lib/crm/last-touched'
import ContactsClient from '@/components/os/crm/ContactsClient'

export const metadata = {
  title: 'Contacts',
}

export default async function ContactsPage() {
  const supabase = await createClient()
  // In parallel with the data below; only needed for the saved column choice.
  const userPromise = supabase.auth.getUser()
  const [contacts, accounts, touched] = await Promise.all([
    getContacts({}, supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getLastTouched(supabase).catch(() => ({ contacts: {}, accounts: {} })),
  ])
  const { data: { user } } = await userPromise

  const channels = Array.from(
    new Set(contacts.map((c) => c.channel).filter((c): c is string => Boolean(c)))
  ).sort()

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <ContactsClient
        contacts={contacts}
        accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
        channels={channels}
        lastTouched={touched.contacts}
        initialColumns={visibilityFromMetadata(user?.user_metadata, 'contacts')}
      />
    </div>
  )
}
