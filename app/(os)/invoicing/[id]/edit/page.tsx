import { redirect } from 'next/navigation'
import InvoiceForm from '@/components/os/InvoiceForm'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getInvoiceById } from '@/lib/db/invoices'
import { getWorkstreams } from '@/lib/db/workstreams'
import { getCompanySettings } from '@/lib/company-settings'
import { listRemittanceAccounts } from '@/lib/db/remittance-accounts'
import { legacyBankLabel } from '@/lib/remittance'
import { createClient } from '@/lib/supabase/server'
import { listPayments } from '@/lib/db/invoice-payments'
import { canReviseInvoice } from '@/lib/invoices/revision-rules'
import { invoicePaymentDefaults } from '@/lib/invoices/payment-defaults'

export const metadata = { title: 'Edit invoice' }

export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const invoice = await getInvoiceById(id, supabase).catch(() => null)

  if (!invoice) {
    redirect('/invoicing')
  }

  if (invoice.status !== 'draft') {
    // A sent invoice with nothing paid can be revised; anything else is locked.
    const payments = await listPayments(invoice.id, supabase).catch(() => [])
    const amountPaid = payments.reduce((sum, p) => sum + Number(p.amount), 0)
    if (!canReviseInvoice(invoice.status, amountPaid)) {
      redirect(`/invoicing/${invoice.id}?warning=edit-blocked`)
    }
  }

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
      initialInvoice={invoice}
      defaultPaymentTermsDays={companySettings?.default_payment_terms_days ?? 14}
      remittanceAccounts={remittanceAccounts.filter((a) => a.active)}
      legacyBankLabel={legacyBankLabel(companySettings)}
      companySettings={companySettings}
      paymentDefaults={paymentDefaults}
    />
  )
}
