import { createClient } from '@/lib/supabase/server'
import { visibilityFromMetadata } from '@/lib/crm/table-columns'
import { getAccounts } from '@/lib/db/accounts'
import { getLastTouched } from '@/lib/crm/last-touched'
import { listTags, accountTagMap } from '@/lib/db/tags'
import { listSavedViews } from '@/lib/db/saved-views'
import { getCompanySettings } from '@/lib/company-settings'
import { mockupFontVars } from '@/lib/fonts'
import AccountsClient from '@/components/os/crm/AccountsClient'

export const metadata = {
  title: 'CRM',
}

export default async function AccountsPage() {
  const supabase = await createClient()
  // In parallel with the data below; only needed for the saved column choice.
  const userPromise = supabase.auth.getUser()

  const [accounts, tags, tagMap, views, companySettings, touched] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    listTags(supabase).catch(() => []),
    accountTagMap(supabase).catch(() => ({})),
    listSavedViews('accounts', supabase).catch(() => []),
    getCompanySettings(supabase).catch(() => null),
    getLastTouched(supabase, { rollUpContacts: true }).catch(() => ({ contacts: {}, accounts: {} })),
  ])
  const { data: { user } } = await userPromise

  const channels = Array.from(
    new Set(accounts.map((a) => a.channel).filter((c): c is string => Boolean(c)))
  ).sort()

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <AccountsClient
        initialAccounts={accounts}
        allTags={tags}
        accountTags={tagMap}
        channels={channels}
        savedViews={views}
        lastTouched={touched.accounts}
        initialColumns={visibilityFromMetadata(user?.user_metadata, 'accounts')}
        defaultTermsDays={companySettings?.default_payment_terms_days ?? 14}
      />
    </div>
  )
}
