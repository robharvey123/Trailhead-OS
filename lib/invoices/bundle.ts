import type { SupabaseClient } from '@supabase/supabase-js'
import { invoiceRecipientEmail } from '@/lib/invoice-bill-to'
import { loadAccountsContact } from '@/lib/invoices/accounts-contact'
import { clientPaymentOptions } from '@/lib/invoices/payment-options'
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
  /** The account's accounts contact (who receives invoices), when set. */
  accountsContact?: Contact | null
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
  /**
   * Set when a retainer collects this invoice by Direct Debit and the client's
   * mandate can be charged: the email and client page then say it will be
   * collected instead of asking for a transfer.
   */
  directDebit: { chargeDate: string | null } | null
  /** PayPal is offered to clients on the online invoice (live mode, switch on). Mentioned in the email and PDF. */
  paypal?: boolean
  /** Card is offered to clients on the online invoice. */
  card?: boolean
  /** Who takes the card for a client: Stripe (adds Apple Pay and Google Pay) or Revolut. */
  cardProvider?: 'stripe' | 'revolut' | null
  /** False when this invoice hides bank details because card or PayPal is offered instead. */
  bankTransfer?: boolean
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
  const accountsContact = await loadAccountsContact(account, client).catch(() => null)
  const totals = calculateTotals(invoice.line_items, invoice.vat_rate)
  const amountPaid = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0))
  const balance = Math.max(roundMoney(totals.total - amountPaid), 0)
  const directDebit = balance > 0.005 ? await loadDirectDebit(invoice, client).catch(() => null) : null
  const options = balance > 0.005 && !directDebit ? await clientPaymentOptions(invoice) : null
  return {
    invoice,
    contact,
    account,
    accountsContact,
    workstream,
    companySettings,
    bankAccount,
    payments,
    remittanceAccounts,
    totals,
    amountPaid,
    balance,
    directDebit,
    paypal: options?.paypal ?? false,
    card: options?.card ?? false,
    cardProvider: options?.cardProvider ?? null,
    bankTransfer: options?.bankTransfer ?? true,
  }
}

const LIVE_COLLECTION = new Set(['pending_customer_approval', 'pending_submission', 'submitted', 'confirmed'])

async function loadDirectDebit(invoice: Invoice, client: SupabaseClient): Promise<InvoiceBundle['directDebit']> {
  if (!invoice.retainer_id) return null
  const { data: retainer } = await client
    .from('retainers')
    .select('collection_method, gocardless_mandate_id, mandate_status')
    .eq('id', invoice.retainer_id)
    .maybeSingle<{ collection_method: string; gocardless_mandate_id: string | null; mandate_status: string | null }>()
  if (!retainer || retainer.collection_method !== 'direct_debit' || !retainer.gocardless_mandate_id) return null
  if (!['pending_submission', 'submitted', 'active'].includes(retainer.mandate_status ?? '')) return null
  const { data: payments } = await client
    .from('gocardless_payments')
    .select('status, charge_date')
    .eq('invoice_id', invoice.id)
    .order('created_at', { ascending: false })
    .limit(1)
  const latest = (payments?.[0] as { status: string; charge_date: string | null } | undefined) ?? null
  // A failed or cancelled collection means the client should pay another way.
  if (latest && !LIVE_COLLECTION.has(latest.status)) return null
  return { chargeDate: latest?.charge_date ?? invoice.due_date ?? null }
}

/**
 * Who an email about this invoice goes to: whoever it was last sent to, else
 * the invoice's bill-to email, else the account's accounts contact / billing
 * email / the invoice contact (lib/invoice-bill-to.ts invoiceRecipientEmail).
 */
export function invoiceRecipients(bundle: Pick<InvoiceBundle, 'invoice' | 'contact' | 'account' | 'accountsContact'>): string[] {
  const { invoice } = bundle
  if ((invoice.sent_to ?? []).length > 0) return invoice.sent_to!
  const email = invoice.bill_to_email?.trim() || invoiceRecipientEmail(bundle.account, bundle.contact, bundle.accountsContact)
  return email ? [email] : []
}
