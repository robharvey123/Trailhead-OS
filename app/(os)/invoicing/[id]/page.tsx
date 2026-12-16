import { notFound } from 'next/navigation'
import InvoiceDetailClient from '@/components/os/InvoiceDetailClient'
import { getAccountById } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { getInvoiceById } from '@/lib/db/invoices'
import { listPayments } from '@/lib/db/invoice-payments'
import { getRemittanceAccountsForInvoice } from '@/lib/db/remittance-accounts'
import { getCompanySettings } from '@/lib/company-settings'
import { legacyBankLabel } from '@/lib/remittance'
import { getWorkstreams } from '@/lib/db/workstreams'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { listInvoiceEvents } from '@/lib/invoices/events'
import { invoicePayUrl } from '@/lib/invoices/links'
import { buildInvoiceRows } from '@/lib/invoices/list'
import { londonDate } from '@/lib/invoices/schedule'
import { invoiceRecipientEmail } from '@/lib/invoice-bill-to'
import { loadAccountsContact } from '@/lib/invoices/accounts-contact'

export const metadata = { title: 'Invoice' }

export default async function InvoiceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ warning?: string; record?: string; send?: string }>
}) {
  const { id } = await params
  const resolvedSearchParams = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const invoice = await getInvoiceById(id, supabase).catch(() => null)

  if (!invoice) {
    notFound()
  }

  const [contact, account, workstreams, payments, printedAccounts, companySettings] = await Promise.all([
    invoice.contact_id ? getContactById(invoice.contact_id, supabase).catch(() => null) : null,
    invoice.account_id ? getAccountById(invoice.account_id, supabase).catch(() => null) : null,
    getWorkstreams(supabase).catch(() => []),
    listPayments(id, supabase).catch(() => []),
    getRemittanceAccountsForInvoice(invoice, supabase).catch(() => []),
    getCompanySettings(supabase).catch(() => null),
  ])
  const [events, accountsContact] = await Promise.all([
    listInvoiceEvents(id),
    loadAccountsContact(account, supabase).catch(() => null),
  ])
  // Mirrors the PDF: chosen or default remittance accounts, else the legacy GBP block.
  const bankAccountLabel =
    printedAccounts.length > 0
      ? printedAccounts.map((a) => a.label).join(', ')
      : (invoice.currency ?? 'GBP') === 'GBP'
        ? legacyBankLabel(companySettings)
        : null
  const stripeCustomerResult = invoice.account_id
    ? await supabase
        .from('stripe_customers')
        .select('subscription_status')
        .eq('account_id', invoice.account_id)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null }
  const workstream =
    workstreams.find((item) => item.id === invoice.workstream_id) ?? null
  const profile = await getCurrentProfile(supabase).catch(() => null)
  const isAdmin = roleIsAdmin(profile?.role)
  const [row] = buildInvoiceRows({
    invoices: [invoice],
    payments: payments.map((p) => ({ invoice_id: id, amount: p.amount, currency: p.currency ?? invoice.currency ?? 'GBP', paid_on: p.paid_on, method: p.method ?? null })),
    events: events.map((e) => ({ invoice_id: id, type: e.type, stage: e.stage, created_at: e.created_at })),
    names: new Map([[id, { client: invoice.bill_to_name ?? account?.name ?? contact?.company ?? contact?.name ?? null, sub: workstream?.label ?? null, email: invoiceRecipientEmail(account, contact, accountsContact) }]]),
    today: londonDate(),
  })

  return (
    <InvoiceDetailClient
      invoice={invoice}
      contact={contact}
      account={account}
      accountsContact={accountsContact}
      payments={payments}
      workstream={workstream}
      subscriptionStatus={stripeCustomerResult.data?.subscription_status ?? null}
      warning={resolvedSearchParams?.warning ?? null}
      isAdmin={isAdmin}
      bankAccountLabel={bankAccountLabel}
      events={events}
      linkUrl={invoice.public_token ? invoicePayUrl(invoice.public_token) : null}
      row={row}
      companySettings={companySettings}
      openRecord={resolvedSearchParams?.record === '1'}
      openSend={resolvedSearchParams?.send === '1'}
    />
  )
}
