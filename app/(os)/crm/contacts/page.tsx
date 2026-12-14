import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { mockupFontVars } from '@/lib/fonts'
import { createClient } from '@/lib/supabase/server'
import { getLastTouched } from '@/lib/crm/last-touched'
import ContactsClient from '@/components/os/crm/ContactsClient'

export const metadata = {
  title: 'Contacts',
}

export default async function ContactsPage() {
  const supabase = await createClient()
  const [contacts, accounts, touched] = await Promise.all([
    getContacts({}, supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getLastTouched(supabase).catch(() => ({ contacts: {}, accounts: {} })),
  ])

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
      />
    </div>
  )
}
