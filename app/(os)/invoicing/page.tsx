import InvoiceListClient from '@/components/os/invoices/InvoiceListClient'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getInvoices } from '@/lib/db/invoices'
import { getWorkstreams } from '@/lib/db/workstreams'
import { buildInvoiceRows, buildKpis, type ListEvent, type ListPayment } from '@/lib/invoices/list'
import { londonDate } from '@/lib/invoices/schedule'
import { invoicePayUrl } from '@/lib/invoices/links'
import { createClient } from '@/lib/supabase/server'
import { invoiceRecipientEmail } from '@/lib/invoice-bill-to'

export const metadata = { title: 'Invoices' }

const TABS = new Set(['all', 'draft', 'awaiting', 'overdue', 'paid', 'cancelled'])
// Old ?status= links keep working.
const LEGACY_TAB: Record<string, string> = { sent: 'awaiting', part_paid: 'awaiting' }

export default async function InvoicingPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string; account?: string; q?: string }>
}) {
  const params = searchParams ? await searchParams : undefined
  const rawTab = params?.status ?? 'all'
  const tab = TABS.has(rawTab) ? rawTab : LEGACY_TAB[rawTab] ?? 'all'
  const supabase = await createClient()
  const [invoices, contacts, accounts, workstreams] = await Promise.all([
    getInvoices({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
  ])

  const ids = invoices.map((i) => i.id)
  const [paymentRes, eventRes] = ids.length
    ? await Promise.all([
        supabase.from('invoice_payments').select('invoice_id, amount, currency, paid_on, method').in('invoice_id', ids),
        supabase
          .from('invoice_events')
          .select('invoice_id, type, stage, created_at')
          .in('invoice_id', ids)
          .in('type', ['sent', 'reminder'])
          .order('created_at', { ascending: false })
          .limit(1000),
      ])
    : [{ data: [] }, { data: [] }]
  const payments = ((paymentRes.data ?? []) as ListPayment[]).map((p) => ({ ...p, amount: Number(p.amount) }))
  const events = (eventRes.data ?? []) as ListEvent[]

  const contactById = new Map(contacts.map((c) => [c.id, c]))
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const workstreamById = new Map(workstreams.map((w) => [w.id, w]))
  const names = new Map(
    invoices.map((invoice) => {
      const contact = invoice.contact_id ? contactById.get(invoice.contact_id) : undefined
      const account = invoice.account_id ? accountById.get(invoice.account_id) : undefined
      const client = invoice.bill_to_name ?? account?.name ?? contact?.company ?? contact?.name ?? null
      const workstream = invoice.workstream_id ? workstreamById.get(invoice.workstream_id) : undefined
      const accountsContact = account?.accounts_contact_id ? contactById.get(account.accounts_contact_id) : undefined
      return [invoice.id, { client, sub: workstream?.label ?? null, email: invoiceRecipientEmail(account, contact, accountsContact) }] as const
    })
  )

  const today = londonDate()
  const rows = buildInvoiceRows({ invoices, payments, events, names, today })
  const kpis = buildKpis({ invoices, rows, payments, today })
  const links = Object.fromEntries(invoices.filter((i) => i.public_token).map((i) => [i.id, invoicePayUrl(i.public_token!)]))

  return (
    <InvoiceListClient
      rows={rows}
      kpis={kpis}
      links={links}
      initialTab={tab}
      initialAccount={params?.account ?? ''}
      initialQuery={params?.q ?? ''}
      accounts={accounts
        .filter((a) => invoices.some((i) => i.account_id === a.id))
        .map((a) => ({ id: a.id, name: a.name }))
        .sort((a, b) => a.name.localeCompare(b.name))}
    />
  )
}
