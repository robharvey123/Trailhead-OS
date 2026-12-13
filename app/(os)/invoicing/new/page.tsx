import InvoiceForm from '@/components/os/InvoiceForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getWorkstreams } from '@/lib/db/workstreams'
import { getCompanySettings } from '@/lib/company-settings'
import { listRemittanceAccounts } from '@/lib/db/remittance-accounts'
import { legacyBankLabel } from '@/lib/remittance'
import { createClient } from '@/lib/supabase/server'
import { invoicePaymentDefaults } from '@/lib/invoices/payment-defaults'

export const metadata = { title: 'New invoice' }

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams?: Promise<{ account_id?: string; engagement_id?: string }>
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const [accounts, contacts, workstreams, companySettings, remittanceAccounts, paymentDefaults] = await Promise.all([
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    getCompanySettings(supabase).catch(() => null),
    listRemittanceAccounts(supabase).catch(() => []),
    invoicePaymentDefaults().catch(() => null),
  ])

  return (
    <InvoiceForm
      accounts={accounts}
      contacts={contacts}
      workstreams={workstreams}
      initialAccountId={resolvedSearchParams?.account_id ?? ''}
      initialEngagementId={resolvedSearchParams?.engagement_id ?? ''}
      vatRegistered={companySettings?.vat_registered ?? false}
      defaultPaymentTermsDays={companySettings?.default_payment_terms_days ?? 14}
      remittanceAccounts={remittanceAccounts.filter((a) => a.active)}
      legacyBankLabel={legacyBankLabel(companySettings)}
      companySettings={companySettings}
      paymentDefaults={paymentDefaults}
    />
  )
}
