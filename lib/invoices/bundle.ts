import type { SupabaseClient } from '@supabase/supabase-js'
import { getBankAccountForCurrency, getCompanySettings, type CompanyBankAccount, type CompanySettings } from '@/lib/company-settings'
import { listPayments } from '@/lib/db/invoice-payments'
import { getRemittanceAccountsForInvoice } from '@/lib/db/remittance-accounts'
import { calculateTotals, roundMoney, type Account, type Contact, type Invoice, type InvoicePayment, type InvoiceTotals, type RemittanceAccount, type Workstream } from '@/lib/types'

/**
 * Everything the PDF, the emails and the client invoice page need for one
 * invoice, loaded once. Works with the session client (RLS) or the service
 * client (cron, public page).
 */
export interface InvoiceBundle {
  invoice: Invoice
  contact: Contact | null
  account: Account | null
  workstream: Workstream | null
  companySettings: CompanySettings | null
  /** Per-currency legacy bank account for non-GBP invoices. */
  bankAccount: CompanyBankAccount | null
  payments: InvoicePayment[]
  remittanceAccounts: RemittanceAccount[]
  totals: InvoiceTotals
  amountPaid: number
  /** Outstanding balance, never below zero. */
  balance: number
}

type RemittanceClient = Parameters<typeof getRemittanceAccountsForInvoice>[1]

async function maybeRow<T>(client: SupabaseClient, table: string, id: string | null | undefined): Promise<T | null> {
  if (!id) return null
  const { data } = await client.from(table).select('*').eq('id', id).maybeSingle()
  return (data as T | null) ?? null
}

export async function loadInvoiceBundle(invoice: Invoice, client: SupabaseClient): Promise<InvoiceBundle> {
  const currency = invoice.currency ?? 'GBP'
  const [contact, account, workstream, companySettings, bankAccount, payments, remittanceAccounts] = await Promise.all([
    maybeRow<Contact>(client, 'contacts', invoice.contact_id).catch(() => null),
    maybeRow<Account>(client, 'accounts', invoice.account_id).catch(() => null),
    maybeRow<Workstream>(client, 'workstreams', invoice.workstream_id).catch(() => null),
    getCompanySettings(client).catch(() => null),
    currency !== 'GBP' ? getBankAccountForCurrency(currency, client).catch(() => null) : Promise.resolve(null),
    listPayments(invoice.id, client).catch(() => [] as InvoicePayment[]),
    getRemittanceAccountsForInvoice(invoice, client as unknown as RemittanceClient).catch(() => [] as RemittanceAccount[]),
  ])
  const totals = calculateTotals(invoice.line_items, invoice.vat_rate)
  const amountPaid = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0))
  const balance = Math.max(roundMoney(totals.total - amountPaid), 0)
  return { invoice, contact, account, workstream, companySettings, bankAccount, payments, remittanceAccounts, totals, amountPaid, balance }
}
