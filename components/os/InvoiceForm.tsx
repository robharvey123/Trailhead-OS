'use client'

import { VAT_CODES, VAT_CODE_LABELS, type VatCode } from '@/lib/books/books'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import AccountCombobox from './AccountCombobox'
import PageHeader from '@/components/ui/PageHeader'
import InvoiceDocument from '@/components/invoice/InvoiceDocument'
import type { CompanySettings } from '@/lib/company-settings'
import UnbilledExpensesWidget from './UnbilledExpensesWidget'
import UnbilledTimeWidget from './UnbilledTimeWidget'
import { deriveInvoiceBillTo } from '@/lib/invoice-bill-to'
import {
  calculateTotals,
  type Account,
  type Contact,
  type ExpenseWithRelations,
  type Invoice,
  type LineItem,
  type RemittanceAccount,
  type UnbilledTimeGroup,
  type Workstream,
} from '@/lib/types'
import type { InvoicePaymentDefaults } from '@/lib/invoices/payment-defaults'
import { formatMoney, SUPPORTED_CURRENCIES } from '@/lib/money'
import { formatInvoiceDate } from '@/lib/invoices/schedule'

function formatInvoiceDateSafe(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? formatInvoiceDate(iso) : iso
}

function createEmptyLineItem(): LineItem {
  return {
    id: crypto.randomUUID(),
    description: '',
    qty: 1,
    unit_price: 0,
  }
}

/** The account's accounts contact, who invoices go to by default. */
function accountsContactOf(account: Account | null, contacts: Contact[]) {
  return account?.accounts_contact_id ? contacts.find((c) => c.id === account.accounts_contact_id) ?? null : null
}

function getContactLabel(contact: Contact) {
  return contact.company ? `${contact.name}, ${contact.company}` : contact.name
}

const TERM_CHIPS: Array<{ days: number; label: string }> = [
  { days: 0, label: 'On receipt' },
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
  { days: 30, label: '30 days' },
]

function Section({ step, title, hint, children }: { step: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="os-card p-5 sm:p-6">
      <div className="flex items-baseline gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-dim)] text-xs font-semibold text-[color:var(--accent-strong)]">{step}</span>
        <div>
          <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
          {hint ? <p className="mt-0.5 text-sm text-[color:var(--text-3)]">{hint}</p> : null}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  )
}

function createEmptyContact(): Contact {
  return {
    id: '',
    workstream_id: null,
    account_id: null,
    name: '',
    company: null,
    email: null,
    phone: null,
    role: null,
    address_line1: null,
    address_line2: null,
    city: null,
    postcode: null,
    country: null,
    channel: null,
    website: null,
    status: 'lead',
    notes: null,
    tags: [],
    created_at: '',
    updated_at: '',
  }
}

const RC_NOTE = 'VAT reverse charge applies. Customer to account for VAT.'
const UK_COUNTRIES = new Set(['uk', 'united kingdom', 'gb', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'])

function addDaysIso(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export default function InvoiceForm({
  accounts,
  contacts,
  workstreams,
  initialInvoice,
  initialAccountId = '',
  initialEngagementId = '',
  vatRegistered = true,
  defaultPaymentTermsDays = 14,
  remittanceAccounts = [],
  legacyBankLabel = null,
  companySettings = null,
  paymentDefaults = null,
}: {
  accounts: Account[]
  contacts: Contact[]
  workstreams: Workstream[]
  initialInvoice?: Invoice
  initialAccountId?: string
  /** Scopes the unbilled-time widget to one engagement (from ?engagement_id=). */
  initialEngagementId?: string
  vatRegistered?: boolean
  defaultPaymentTermsDays?: number
  /** Active remittance accounts (all currencies) for the bank account picker. */
  remittanceAccounts?: RemittanceAccount[]
  /** Label for the legacy GBP block on company settings, e.g. "Main account (04-06-05, ••••1234)". */
  legacyBankLabel?: string | null
  /** For the live preview's From block. */
  companySettings?: CompanySettings | null
  /** Which online payment routes exist and are on by default (Settings). */
  paymentDefaults?: InvoicePaymentDefaults | null
}) {
  const router = useRouter()
  const initialContact =
    contacts.find((contact) => contact.id === initialInvoice?.contact_id) ?? createEmptyContact()
  const initialAccount = accounts.find((account) => account.id === (initialInvoice?.account_id ?? initialAccountId)) ?? null
  const initialDerivedBillTo = deriveInvoiceBillTo(
    initialAccount,
    initialContact.id ? initialContact : null,
    accountsContactOf(initialAccount, contacts)
  )
  const [accountId, setAccountId] = useState(initialInvoice?.account_id ?? initialAccountId)
  const [contactSearch, setContactSearch] = useState(
    initialInvoice?.contact_id
      ? getContactLabel(
          contacts.find((contact) => contact.id === initialInvoice.contact_id) ?? createEmptyContact()
        )
      : ''
  )
  const [contactId, setContactId] = useState(initialInvoice?.contact_id ?? '')
  const [workstreamId, setWorkstreamId] = useState(initialInvoice?.workstream_id ?? '')
  const [issueDate, setIssueDate] = useState(
    initialInvoice?.issue_date ?? new Date().toISOString().slice(0, 10)
  )
  const [dueDate, setDueDate] = useState(initialInvoice?.due_date ?? '')
  const [vatRate, setVatRate] = useState(String(initialInvoice?.vat_rate ?? (vatRegistered ? 20 : 0)))
  const [notes, setNotes] = useState(initialInvoice?.notes ?? '')
  // Multi-currency: the client is billed in `currency`, but amounts are ENTERED in
  // GBP (authoritative) and converted at the quoted rate (1 GBP = N foreign). A GBP
  // invoice is unchanged. When editing a non-GBP invoice, the stored foreign line
  // prices are converted back to GBP for the form.
  const [currency, setCurrency] = useState(initialInvoice?.currency ?? 'GBP')
  const initialQuote =
    initialInvoice?.fx_rate_quote ??
    (initialInvoice?.fx_rate_to_gbp ? 1 / initialInvoice.fx_rate_to_gbp : 1)
  const [fxQuote, setFxQuote] = useState(
    initialInvoice?.currency && initialInvoice.currency !== 'GBP' && initialInvoice.fx_rate_quote
      ? String(initialInvoice.fx_rate_quote)
      : ''
  )
  const [fxSource, setFxSource] = useState(initialInvoice?.fx_rate_source ?? '')
  const [fxDate, setFxDate] = useState(initialInvoice?.fx_rate_date ?? '')
  const [fetchingRate, setFetchingRate] = useState(false)
  const [fxFetchError, setFxFetchError] = useState<string | null>(null)
  const [lineItems, setLineItems] = useState<LineItem[]>(
    initialInvoice?.line_items.length
      ? initialInvoice.currency && initialInvoice.currency !== 'GBP'
        ? initialInvoice.line_items.map((li) => ({ ...li, unit_price: Math.round((li.unit_price / (initialQuote || 1)) * 100) / 100 }))
        : initialInvoice.line_items
      : initialInvoice
        ? []
        : [createEmptyLineItem()]
  )
  const [savingAs, setSavingAs] = useState<'draft' | 'sent' | 'edit' | 'send' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [billedExpenseIds, setBilledExpenseIds] = useState<string[]>([])
  const [billedTimeEntryIds, setBilledTimeEntryIds] = useState<string[]>([])
  const [billToName, setBillToName] = useState(initialInvoice?.bill_to_name ?? initialDerivedBillTo.bill_to_name ?? '')
  const [billToAddress, setBillToAddress] = useState(initialInvoice?.bill_to_address ?? initialDerivedBillTo.bill_to_address ?? '')
  const [billToCity, setBillToCity] = useState(initialInvoice?.bill_to_city ?? initialDerivedBillTo.bill_to_city ?? '')
  const [billToPostcode, setBillToPostcode] = useState(initialInvoice?.bill_to_postcode ?? initialDerivedBillTo.bill_to_postcode ?? '')
  const [billToCountry, setBillToCountry] = useState(initialInvoice?.bill_to_country ?? initialDerivedBillTo.bill_to_country ?? '')
  const [billToEmail, setBillToEmail] = useState(initialInvoice?.bill_to_email ?? initialDerivedBillTo.bill_to_email ?? '')
  const [billToPhone, setBillToPhone] = useState(initialInvoice?.bill_to_phone ?? initialDerivedBillTo.bill_to_phone ?? '')
  const [billToVatNumber, setBillToVatNumber] = useState(initialInvoice?.bill_to_vat_number ?? initialDerivedBillTo.bill_to_vat_number ?? '')
  const [billToCompanyNumber, setBillToCompanyNumber] = useState(initialInvoice?.bill_to_company_number ?? initialDerivedBillTo.bill_to_company_number ?? '')
  // Billing details start collapsed once they are filled in from an account.
  const [billOpen, setBillOpen] = useState(!(initialInvoice?.bill_to_name ?? initialDerivedBillTo.bill_to_name))
  const [poNumber, setPoNumber] = useState(initialInvoice?.po_number ?? '')
  const [vatNote, setVatNote] = useState(initialInvoice?.vat_note ?? '')
  const [vatCode, setVatCode] = useState<VatCode | ''>(initialInvoice?.vat_code ?? '')
  // Bank account printed on the invoice. '' = the default for the currency.
  const [remittanceAccountId, setRemittanceAccountId] = useState(initialInvoice?.remittance_account_id ?? '')
  const cardConfigured = paymentDefaults?.cardConfigured ?? false
  const cardDefault = paymentDefaults?.cardDefault ?? false
  const paypalAvailable = paymentDefaults?.paypalConfigured ?? false
  const paypalDefault = paymentDefaults?.paypalDefault ?? false
  const [offerBank, setOfferBank] = useState(initialInvoice?.bank_transfer_offered ?? true)
  const [offerCard, setOfferCard] = useState(initialInvoice?.card_payment_override ?? cardDefault)
  const [offerPaypal, setOfferPaypal] = useState(initialInvoice?.paypal_payment_override ?? paypalDefault)
  const onlineOffered = (cardConfigured && offerCard) || (paypalAvailable && offerPaypal)
  const [isRecurring, setIsRecurring] = useState(initialInvoice?.is_recurring ?? false)
  const [recurringInterval, setRecurringInterval] = useState<'month' | 'year'>(initialInvoice?.recurring_interval ?? 'month')
  const selectionSyncReadyRef = useRef(false)
  // Once the due date has been edited by hand it stops tracking the issue date.
  function paymentChoicePayload(): Record<string, boolean | null> {
    const out: Record<string, boolean | null> = {}
    const card = offerCard === cardDefault ? null : offerCard
    if (card !== null || initialInvoice?.card_payment_override != null) out.card_payment_override = card
    const paypal = offerPaypal === paypalDefault ? null : offerPaypal
    if (paypal !== null || initialInvoice?.paypal_payment_override != null) out.paypal_payment_override = paypal
    const bank = offerBank || !onlineOffered
    if (!bank || initialInvoice?.bank_transfer_offered === false) out.bank_transfer_offered = bank
    return out
  }

  const dueDateTouched = useRef(Boolean(initialInvoice?.due_date))
  const prevAccountIdRef = useRef(accountId)

  const selectedAccount = accounts.find((account) => account.id === accountId) ?? null
  const accountTermsDays = selectedAccount?.payment_terms_days ?? defaultPaymentTermsDays
  const poRequired = Boolean(selectedAccount?.po_required)
  const nonUkVatHint =
    vatRegistered &&
    Boolean(billToCountry.trim()) &&
    !UK_COUNTRIES.has(billToCountry.trim().toLowerCase())

  const filteredContacts = contacts.filter((contact) => {
    if (accountId && contact.account_id !== accountId) {
      return false
    }
    const query = contactSearch.trim().toLowerCase()
    if (!query) {
      return true
    }

    return getContactLabel(contact).toLowerCase().includes(query)
  })

  // GBP totals are what Rob books; foreign totals are what the client is billed.
  const totals = calculateTotals(lineItems, Number(vatRate) || 0)
  const isForeign = currency !== 'GBP'
  const bankAccountsForCurrency = remittanceAccounts.filter((a) => a.currency === currency)
  const defaultBankAccounts = bankAccountsForCurrency.filter((a) => a.print_by_default !== false)
  const defaultBankOptionLabel =
    defaultBankAccounts.length > 0
      ? `Default: ${defaultBankAccounts.map((a) => a.label).join(', ')}`
      : currency === 'GBP' && legacyBankLabel
        ? `${legacyBankLabel} (default)`
        : 'Default'
  // A chosen account from another currency can't print: drop back to the default.
  const effectiveRemittanceAccountId = bankAccountsForCurrency.some((a) => a.id === remittanceAccountId) ? remittanceAccountId : ''
  const quote = isForeign ? Number(fxQuote) : 1
  const hasValidQuote = !isForeign || (Number.isFinite(quote) && quote > 0)
  // Catch the "typed the amount into the rate box" mistake (e.g. 3500).
  const rateLooksWrong = isForeign && Number.isFinite(quote) && quote > 0 && (quote < 0.02 || quote > 1000)

  async function fetchRate() {
    if (!isForeign) return
    setFetchingRate(true)
    setFxFetchError(null)
    try {
      const res = await fetch(`/api/fx/rate?from=GBP&to=${currency}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to fetch rate')
      setFxQuote(String(data.rate))
      setFxSource(data.source)
      setFxDate(data.date)
    } catch (e) {
      setFxFetchError(e instanceof Error ? e.message : 'Failed to fetch rate')
    } finally {
      setFetchingRate(false)
    }
  }
  // Auto-snapshot the rate the moment a non-GBP currency is chosen (or when a
  // non-GBP draft is opened without one, e.g. a recurring clone flagged for
  // re-snapshot). Never overwrites a rate that is already set; on failure the
  // error shows and the rate can be typed manually.
  useEffect(() => {
    if (!isForeign || fxQuote) return
    void fetchRate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency])

  const foreignLineItems = isForeign && hasValidQuote
    ? lineItems.map((li) => ({ ...li, unit_price: Math.round(li.unit_price * quote * 100) / 100 }))
    : lineItems
  const foreignTotals = calculateTotals(foreignLineItems, Number(vatRate) || 0)

  useEffect(() => {
    if (!selectionSyncReadyRef.current) {
      selectionSyncReadyRef.current = true
      return
    }

    const nextAccount = accounts.find((account) => account.id === accountId) ?? null
    const nextContact = contacts.find((contact) => contact.id === contactId) ?? null
    const nextBillTo = deriveInvoiceBillTo(nextAccount, nextContact, accountsContactOf(nextAccount, contacts))

    setBillToName(nextBillTo.bill_to_name ?? '')
    setBillToAddress(nextBillTo.bill_to_address ?? '')
    setBillToCity(nextBillTo.bill_to_city ?? '')
    setBillToPostcode(nextBillTo.bill_to_postcode ?? '')
    setBillToCountry(nextBillTo.bill_to_country ?? '')
    setBillToEmail(nextBillTo.bill_to_email ?? '')
    setBillToPhone(nextBillTo.bill_to_phone ?? '')
    setBillToVatNumber(nextBillTo.bill_to_vat_number ?? '')
    setBillToCompanyNumber(nextBillTo.bill_to_company_number ?? '')
  }, [accountId, contactId, accounts, contacts])

  // Picking an account pulls its defaults: sole contact, currency (new invoices
  // only), and payment terms for the due date.
  useEffect(() => {
    if (prevAccountIdRef.current === accountId) return
    prevAccountIdRef.current = accountId
    if (!accountId) return
    const account = accounts.find((a) => a.id === accountId) ?? null
    if (!account) return

    // The accounts contact if one is set, else the account's only contact.
    const accountContacts = contacts.filter((c) => c.account_id === accountId)
    const pick = accountsContactOf(account, contacts) ?? (accountContacts.length === 1 ? accountContacts[0] : null)
    if (pick) {
      setContactId(pick.id)
      setContactSearch(getContactLabel(pick))
    }
    if (!initialInvoice && account.currency) setCurrency(account.currency)
    if (!dueDateTouched.current) {
      setDueDate(addDaysIso(issueDate, account.payment_terms_days ?? defaultPaymentTermsDays))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId])

  // The due date tracks the issue date until it is edited by hand.
  useEffect(() => {
    if (dueDateTouched.current || !issueDate) return
    setDueDate(addDaysIso(issueDate, accountTermsDays))
  }, [issueDate, accountTermsDays])

  function updateLineItem(id: string, patch: Partial<LineItem>) {
    setLineItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item))
    )
  }


  function handleExpensesSelected(expenses: ExpenseWithRelations[]) {
    const expenseLineItems: LineItem[] = expenses.map((e) => ({
      id: crypto.randomUUID(),
      description: `Expense: ${e.description} (${e.date})`,
      qty: 1,
      unit_price: Number(e.amount),
    }))
    setLineItems((current) => [...current, ...expenseLineItems])
    setBilledExpenseIds((current) => [...current, ...expenses.map((e) => e.id)])
  }

  function handleTimeSelected(groups: UnbilledTimeGroup[]) {
    const timeLineItems: LineItem[] = groups.map((g) => ({
      id: crypto.randomUUID(),
      // Intentionally GBP: this is the hourly RATE, which comes from the
      // engagement, not the invoice. Rates are not multi-currency, so do not
      // "fix" this to the invoice currency — it would break the audit trail.
      description: `${g.project_name}, ${(g.minutes / 60).toFixed(2)}h @ £${g.rate.toFixed(2)}/h`,
      qty: 1,
      // Round to 2dp at creation so the OS total, PDF, and Stripe pence agree.
      unit_price: Math.round(g.amount * 100) / 100,
    }))
    setLineItems((current) => [...current, ...timeLineItems])
    setBilledTimeEntryIds((current) => [...current, ...groups.flatMap((g) => g.entry_ids)])
  }

  /** A sent invoice being changed: saving makes a new revision. */
  const revising = Boolean(initialInvoice && initialInvoice.status !== 'draft')
  const nextRevision = (initialInvoice?.revision ?? 1) + 1

  /** 'send' saves, then opens the send dialog on the invoice page. */
  async function submitInvoice(mode: 'draft' | 'sent' | 'edit' | 'send') {
    const nextStatus = mode === 'send' ? (initialInvoice ? 'edit' : 'draft') : mode
    const after = mode === 'send' ? '?send=1' : ''
    setSavingAs(mode)
    setError(null)

    const sanitizedLineItems = lineItems
      .map((item) => ({
        ...item,
        description: item.description.trim(),
        qty: Number(item.qty),
        unit_price: Number(item.unit_price),
      }))
      // A blank starter line is ignored rather than blocking the save.
      .filter((item) => item.description || item.unit_price > 0)

    if (sanitizedLineItems.length === 0) {
      setError('Add at least one line item before saving.')
      setSavingAs(null)
      return
    }

    const hasInvalidLineItems = sanitizedLineItems.some(
      (item) =>
        !item.description ||
        !Number.isFinite(item.qty) ||
        item.qty < 1 ||
        !Number.isFinite(item.unit_price) ||
        item.unit_price < 0
    )

    if (hasInvalidLineItems) {
      setError('Each line item needs a description, quantity of at least 1, and a valid unit price.')
      setSavingAs(null)
      return
    }

    if (isForeign && !hasValidQuote) {
      setError(`Enter the exchange rate (1 GBP = N ${currency}) for a ${currency} invoice.`)
      setSavingAs(null)
      return
    }
    if (rateLooksWrong) {
      setError(`That exchange rate looks wrong (1 GBP = ${fxQuote} ${currency}). Enter the rate, e.g. ~1.3 for USD, not the amount.`)
      setSavingAs(null)
      return
    }
    if (poRequired && !poNumber.trim()) {
      setError(`${selectedAccount?.name ?? 'This account'} requires a PO number on every invoice.`)
      setSavingAs(null)
      return
    }

    try {
      // Amounts are entered in GBP; store line prices in the invoice currency so the
      // client sees the currency they pay. GBP invoices store as-is.
      const outLineItems = isForeign
        ? sanitizedLineItems.map((li) => ({ ...li, unit_price: Math.round(li.unit_price * quote * 100) / 100 }))
        : sanitizedLineItems
      const payload = {
        account_id: accountId || null,
        contact_id: contactId || null,
        workstream_id: workstreamId || null,
        issue_date: issueDate,
        due_date: dueDate || null,
        vat_rate: Number(vatRate) || 0,
        bill_to_name: billToName || null,
        bill_to_address: billToAddress || null,
        bill_to_city: billToCity || null,
        bill_to_postcode: billToPostcode || null,
        bill_to_country: billToCountry || null,
        bill_to_email: billToEmail || null,
        bill_to_phone: billToPhone || null,
        bill_to_vat_number: billToVatNumber || null,
        bill_to_company_number: billToCompanyNumber || null,
        po_number: poNumber || null,
        vat_note: vatNote || null,
        // Left out unless chosen, so saving works before the VAT codes migration.
        ...(vatCode ? { vat_code: vatCode } : initialInvoice?.vat_code ? { vat_code: null } : {}),
        remittance_account_id: effectiveRemittanceAccountId || null,
        // Payment choices: null means "follow Settings". Left out when unchanged
        // from the default, so saving works before the payment options migration.
        ...paymentChoicePayload(),
        notes,
        line_items: outLineItems,
        // Currency and FX are frozen once sent, so a revision leaves them out.
        ...(revising
          ? {}
          : {
              currency,
              fx_rate_quote: isForeign ? quote : null,
              fx_rate_source: isForeign ? fxSource.trim() || null : null,
              fx_rate_date: isForeign ? fxDate.trim() || null : null,
            }),
        status: nextStatus === 'edit' ? initialInvoice?.status ?? 'draft' : nextStatus,
        is_recurring: isRecurring,
        recurring_interval: isRecurring ? recurringInterval : null,
      }

      if (initialInvoice) {
        const response = await fetch(`/api/invoices/${initialInvoice.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.error || 'Failed to update invoice')
        }

        if (billedExpenseIds.length > 0) {
          await fetch('/api/expenses/mark-billed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              expense_ids: billedExpenseIds,
              invoice_id: data.invoice.id,
            }),
          })
        }

        if (billedTimeEntryIds.length > 0) {
          await fetch('/api/timesheet/mark-billed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              time_entry_ids: billedTimeEntryIds,
              invoice_id: data.invoice.id,
            }),
          })
        }

        router.push(`/invoicing/${data.invoice.id}${after}`)
        router.refresh()
        return
      }

      const response = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to create invoice')
      }

      if (billedExpenseIds.length > 0) {
        await fetch('/api/expenses/mark-billed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expense_ids: billedExpenseIds,
            invoice_id: data.invoice.id,
          }),
        })
      }

      if (billedTimeEntryIds.length > 0) {
        await fetch('/api/timesheet/mark-billed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            time_entry_ids: billedTimeEntryIds,
            invoice_id: data.invoice.id,
          }),
        })
      }

      router.push(`/invoicing/${data.invoice.id}${after}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save invoice')
      setSavingAs(null)
    }
  }

  const previewBillTo = {
    bill_to_name: billToName || null,
    bill_to_address: billToAddress || null,
    bill_to_city: billToCity || null,
    bill_to_postcode: billToPostcode || null,
    bill_to_country: billToCountry || null,
    bill_to_email: billToEmail || null,
    bill_to_phone: billToPhone || null,
    bill_to_vat_number: billToVatNumber || null,
    bill_to_company_number: billToCompanyNumber || null,
  }
  const previewLines = foreignLineItems.filter((li) => li.description.trim() || li.unit_price > 0)
  const previewTotals = calculateTotals(previewLines, Number(vatRate) || 0)
  const billSummary = [billToAddress, [billToCity, billToPostcode].filter(Boolean).join(', '), billToCountry].filter((l) => l && l.trim())
  const busy = savingAs !== null
  const isDraft = !initialInvoice || initialInvoice.status === 'draft'

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        back={initialInvoice ? { href: `/invoicing/${initialInvoice.id}`, label: initialInvoice.invoice_number } : { href: '/invoicing', label: 'Invoices' }}
        eyebrow="Finance"
        title={initialInvoice ? `${revising ? 'Revise' : 'Edit'} ${initialInvoice.invoice_number}` : 'New invoice'}
      />

      {revising ? (
        <div className="mb-5 rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-3 text-sm text-[color:var(--amber-strong)]">
          This invoice has been sent. Saving makes it {initialInvoice?.invoice_number} rev {nextRevision}, with the same number and client link, and keeps a copy of the version the client already has. Send it again so they have the new version.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-5">
          <Section step={1} title="Who is it for" hint="Pick the account. Billing details and terms fill in from it.">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <AccountCombobox
                  label="Account"
                  value={accountId}
                  selectedName={selectedAccount?.name ?? ''}
                  onChange={(account) => setAccountId(account.id)}
                />
              </div>
              <div className="space-y-2">
                <span className="field-label block">Contact</span>
                <select value={contactId} onChange={(event) => setContactId(event.target.value)} className="os-select w-full">
                  <option value="">No contact</option>
                  {filteredContacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {getContactLabel(contact)}
                    </option>
                  ))}
                </select>
                {!accountId && contacts.length > 20 ? (
                  <input
                    value={contactSearch}
                    onChange={(event) => setContactSearch(event.target.value)}
                    placeholder="Filter contacts"
                    className="os-input w-full"
                  />
                ) : null}
              </div>
            </div>

            <div className="mt-4 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="os-label">Billed to</p>
                  {billToName ? (
                    <p className="mt-1.5 font-medium text-[color:var(--text)]">{billToName}</p>
                  ) : (
                    <p className="mt-1.5 font-medium text-[color:var(--amber-strong)]">No client name yet. Pick an account or add details.</p>
                  )}
                  {billSummary.map((line) => (
                    <p key={line} className="whitespace-pre-wrap text-[color:var(--text-2)]">{line}</p>
                  ))}
                  {billToEmail ? <p className="mt-1 text-[color:var(--text-2)]">{billToEmail}</p> : <p className="mt-1 text-xs text-[color:var(--text-3)]">No email. Add one to send it from here.</p>}
                </div>
                <button type="button" onClick={() => setBillOpen((v) => !v)} className="btn btn-ghost btn-sm shrink-0">
                  {billOpen ? 'Done' : 'Edit details'}
                </button>
              </div>

              {billOpen ? (
                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[color:var(--border)] pt-4 md:grid-cols-2">
                  <label className="space-y-2 md:col-span-2">
                    <span className="field-label block">Name on invoice</span>
                    <input value={billToName} onChange={(event) => setBillToName(event.target.value)} placeholder="Company or recipient" className="os-input w-full" />
                  </label>
                  <label className="space-y-2 md:col-span-2">
                    <span className="field-label block">Address</span>
                    <textarea value={billToAddress} onChange={(event) => setBillToAddress(event.target.value)} rows={3} placeholder="Street address" className="os-textarea w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">City</span>
                    <input value={billToCity} onChange={(event) => setBillToCity(event.target.value)} className="os-input w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">Postcode</span>
                    <input value={billToPostcode} onChange={(event) => setBillToPostcode(event.target.value)} className="os-input w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">Country</span>
                    <input value={billToCountry} onChange={(event) => setBillToCountry(event.target.value)} className="os-input w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">Email for invoices</span>
                    <input type="email" value={billToEmail} onChange={(event) => setBillToEmail(event.target.value)} className="os-input w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">Phone</span>
                    <input value={billToPhone} onChange={(event) => setBillToPhone(event.target.value)} className="os-input w-full" />
                  </label>
                  <label className="space-y-2">
                    <span className="field-label block">VAT number</span>
                    <input value={billToVatNumber} onChange={(event) => setBillToVatNumber(event.target.value)} placeholder="Client VAT number" className="os-input w-full" />
                  </label>
                  <label className="space-y-2 md:col-span-2">
                    <span className="field-label block">Company number</span>
                    <input value={billToCompanyNumber} onChange={(event) => setBillToCompanyNumber(event.target.value)} placeholder="Client company number" className="os-input w-full" />
                  </label>
                  <p className="text-xs text-[color:var(--text-3)] md:col-span-2">
                    {selectedAccount ? `Changes apply to this invoice only. ${selectedAccount.name} itself is unchanged.` : 'Changes apply to this invoice only.'}
                  </p>
                </div>
              ) : null}
            </div>

            {nonUkVatHint ? (
              <div className="mt-4 rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[color:var(--amber-strong)]">
                <p>Non-UK client. Consider 0% VAT with a reverse charge note.</p>
                {vatNote ? (
                  <label className="mt-2 block space-y-1">
                    <span className="text-xs">VAT note (printed on the PDF)</span>
                    <input value={vatNote} onChange={(event) => setVatNote(event.target.value)} className="os-input w-full" />
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setVatNote(RC_NOTE)
                      setVatRate('0')
                    }}
                    className="btn btn-ghost btn-sm mt-2"
                  >
                    Set 0% VAT and reverse charge note
                  </button>
                )}
              </div>
            ) : vatNote ? (
              <label className="mt-4 block space-y-1">
                <span className="field-label block">VAT note (printed on the PDF)</span>
                <input value={vatNote} onChange={(event) => setVatNote(event.target.value)} className="os-input w-full" />
              </label>
            ) : null}
          </Section>

          <Section step={2} title="What you're billing" hint={isForeign ? `Enter prices in GBP. The client is billed in ${currency} at the rate below.` : 'Totals update as you type.'}>
            {(accountId || initialEngagementId) && (
              <div className="mb-4">
                <UnbilledTimeWidget accountId={accountId} engagementId={initialEngagementId || undefined} onSelect={handleTimeSelected} />
              </div>
            )}
            {accountId && (
              <div className="mb-4">
                <UnbilledExpensesWidget accountId={accountId} onSelect={handleExpensesSelected} />
              </div>
            )}

            <div className="hidden grid-cols-[minmax(0,1fr)_72px_120px_110px_32px] gap-2 px-1 pb-2 md:grid">
              <span className="os-label">Description</span>
              <span className="os-label text-right">Qty</span>
              <span className="os-label text-right">Price (GBP)</span>
              <span className="os-label text-right">Amount</span>
              <span />
            </div>
            <div className="space-y-2">
              {lineItems.length === 0 ? (
                <div className="rounded-card border border-dashed border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-6 text-center text-sm text-[color:var(--text-3)]">
                  No lines yet. Add one, or pull in unbilled time and expenses above.
                </div>
              ) : null}
              {lineItems.map((item) => (
                <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_72px_110px_32px] items-center gap-2 md:grid-cols-[minmax(0,1fr)_72px_120px_110px_32px]">
                  <input
                    value={item.description}
                    onChange={(event) => updateLineItem(item.id, { description: event.target.value })}
                    placeholder="What was it for?"
                    aria-label="Description"
                    className="os-input col-span-4 w-full md:col-span-1"
                  />
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={item.qty}
                    aria-label="Quantity"
                    onChange={(event) => updateLineItem(item.id, { qty: Number(event.target.value) })}
                    className="os-input w-full text-right tabular-nums"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={item.unit_price}
                    aria-label="Unit price in GBP"
                    onChange={(event) => updateLineItem(item.id, { unit_price: Number(event.target.value) })}
                    className="os-input w-full text-right tabular-nums"
                  />
                  <span className="hidden text-right text-sm tabular-nums text-[color:var(--text)] md:block">{formatMoney(item.qty * item.unit_price, 'GBP')}</span>
                  <button
                    type="button"
                    onClick={() => setLineItems((current) => current.filter((li) => li.id !== item.id))}
                    className="flex h-8 w-8 items-center justify-center rounded-control text-lg text-[color:var(--text-3)] hover:bg-[var(--red-dim)] hover:text-[color:var(--red-strong)]"
                    aria-label="Remove line"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setLineItems((current) => [...current, createEmptyLineItem()])} className="btn btn-ghost btn-sm mt-3">
              + Add line
            </button>

            <label className="mt-5 block space-y-2">
              <span className="field-label block">Notes on the invoice</span>
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={3}
                placeholder="Optional. Printed under the totals, e.g. a project reference or thank you."
                className="os-textarea w-full"
              />
            </label>
          </Section>

          <Section step={3} title="Terms" hint="When it is due, and how it is paid.">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="space-y-2">
                <span className="field-label block">Issue date</span>
                <input type="date" value={issueDate} onChange={(event) => setIssueDate(event.target.value)} className="os-input w-full" />
              </label>
              <div className="space-y-2">
                <span className="field-label block">Due</span>
                <div className="flex flex-wrap gap-1.5">
                  {TERM_CHIPS.map((chip) => {
                    const active = Boolean(issueDate) && dueDate === addDaysIso(issueDate, chip.days)
                    return (
                      <button
                        key={chip.days}
                        type="button"
                        onClick={() => {
                          dueDateTouched.current = true
                          setDueDate(addDaysIso(issueDate, chip.days))
                        }}
                        className={`rounded-pill border px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                            : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    )
                  })}
                </div>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(event) => {
                    dueDateTouched.current = true
                    setDueDate(event.target.value)
                  }}
                  className="os-input w-full"
                />
                {!dueDateTouched.current && dueDate ? (
                  <span className="block text-xs text-[color:var(--text-3)]">
                    {accountTermsDays} days{selectedAccount?.payment_terms_days ? `, ${selectedAccount.name} terms` : ', your default terms'}.
                  </span>
                ) : null}
              </div>
              <label className="space-y-2">
                <span className="field-label block">Currency</span>
                <select value={currency} onChange={(event) => setCurrency(event.target.value)} disabled={revising} className="os-select w-full">
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-2">
                <span className="field-label block">VAT rate (%)</span>
                <input type="number" min="0" max="100" step="0.01" value={vatRate} onChange={(event) => setVatRate(event.target.value)} className="os-input w-full" />
              </label>
              <label className="space-y-2">
                <span className="field-label block">VAT treatment (for the books)</span>
                <select value={vatCode} onChange={(event) => setVatCode(event.target.value as VatCode | '')} className="os-select w-full">
                  <option value="">Automatic, from the rate and country</option>
                  {VAT_CODES.map((code) => (
                    <option key={code} value={code}>{VAT_CODE_LABELS[code]}</option>
                  ))}
                </select>
              </label>

              {isForeign ? (
                <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4 md:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-[color:var(--text)]">Exchange rate</p>
                    <button type="button" onClick={() => void fetchRate()} disabled={fetchingRate} className="btn btn-ghost btn-sm">
                      {fetchingRate ? 'Fetching…' : 'Refresh rate (Wise)'}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--text-2)]">
                    {fxSource ? `Fetched from ${fxSource}${fxDate ? ` on ${fxDate}` : ''}.` : 'Fetched automatically when you pick the currency.'} Prices are entered in GBP.
                  </p>
                  {fxFetchError ? <p className="mt-2 text-xs text-[color:var(--red-strong)]">{fxFetchError}</p> : null}
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                    <label className="space-y-1">
                      <span className="field-label block">1 GBP = ? {currency}</span>
                      <input type="number" min="0" step="0.0001" inputMode="decimal" value={fxQuote} onChange={(event) => setFxQuote(event.target.value)} disabled={revising} placeholder="e.g. 1.3481" className="os-input w-full" />
                      {rateLooksWrong ? (
                        <span className="text-xs text-[color:var(--red-strong)]">That looks like an amount, not a rate. 1 GBP is about 1.3 {currency}.</span>
                      ) : null}
                    </label>
                    <label className="space-y-1">
                      <span className="field-label block">Rate source</span>
                      <input type="text" value={fxSource} onChange={(event) => setFxSource(event.target.value)} placeholder="e.g. Wise mid-market" className="os-input w-full" />
                    </label>
                    <label className="space-y-1">
                      <span className="field-label block">Rate date</span>
                      <input type="date" value={fxDate ?? ''} onChange={(event) => setFxDate(event.target.value)} className="os-input w-full" />
                    </label>
                  </div>
                </div>
              ) : null}

              {bankAccountsForCurrency.length > 0 ? (
                <label className="space-y-2">
                  <span className="field-label block">Paid into</span>
                  <select value={effectiveRemittanceAccountId} onChange={(event) => setRemittanceAccountId(event.target.value)} className="os-select w-full">
                    <option value="">{defaultBankOptionLabel}</option>
                    {bankAccountsForCurrency.map((a) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <div className="space-y-2 md:col-span-2">
                <span className="field-label block">How the client can pay</span>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  <label className={`flex items-center gap-2 ${onlineOffered ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={offerBank || !onlineOffered}
                      disabled={!onlineOffered}
                      onChange={(event) => setOfferBank(event.target.checked)}
                      className="h-4 w-4"
                    />
                    <span className="text-sm text-[color:var(--text-2)]">Bank transfer</span>
                  </label>
                  <label className={`flex items-center gap-2 ${cardConfigured ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={cardConfigured && offerCard}
                      disabled={!cardConfigured}
                      onChange={(event) => setOfferCard(event.target.checked)}
                      className="h-4 w-4"
                    />
                    <span className="text-sm text-[color:var(--text-2)]">Card</span>
                  </label>
                  <label className={`flex items-center gap-2 ${paypalAvailable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={paypalAvailable && offerPaypal}
                      disabled={!paypalAvailable}
                      onChange={(event) => setOfferPaypal(event.target.checked)}
                      className="h-4 w-4"
                    />
                    <span className="text-sm text-[color:var(--text-2)]">PayPal</span>
                  </label>
                </div>
                <p className="text-xs text-[color:var(--text-3)]">
                  {!onlineOffered
                    ? 'Bank transfer stays on while no card or PayPal option is ticked, so the client always has a way to pay.'
                    : 'Defaults come from Settings > Invoicing. Changes here apply to this invoice only.'}
                </p>
              </div>
              <label className="space-y-2">
                <span className="field-label block">
                  PO number{poRequired ? <span className="text-[color:var(--red-strong)]"> *</span> : null}
                </span>
                <input
                  value={poNumber}
                  onChange={(event) => setPoNumber(event.target.value)}
                  placeholder={poRequired ? `Required by ${selectedAccount?.name ?? 'this account'}` : 'Optional'}
                  className="os-input w-full"
                />
              </label>
              <label className="space-y-2">
                <span className="field-label block">Workstream</span>
                <select value={workstreamId} onChange={(event) => setWorkstreamId(event.target.value)} className="os-select w-full">
                  <option value="">No workstream</option>
                  {workstreams.map((workstream) => (
                    <option key={workstream.id} value={workstream.id}>
                      {workstream.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="md:col-span-2">
                <label className="flex cursor-pointer items-center gap-3">
                  <input type="checkbox" checked={isRecurring} onChange={(event) => setIsRecurring(event.target.checked)} className="h-4 w-4" />
                  <span className="text-sm text-[color:var(--text-2)]">Repeat this invoice</span>
                </label>
                {isRecurring ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {(['month', 'year'] as const).map((interval) => (
                      <button
                        key={interval}
                        type="button"
                        onClick={() => setRecurringInterval(interval)}
                        className={`rounded-pill border px-3 py-1 text-xs font-medium transition ${
                          recurringInterval === interval
                            ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                            : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
                        }`}
                      >
                        {interval === 'month' ? 'Monthly' : 'Yearly'}
                      </button>
                    ))}
                    <span className="text-xs text-[color:var(--text-3)]">A new draft is created each {recurringInterval} from the issue date.</span>
                  </div>
                ) : null}
              </div>
            </div>
          </Section>
        </div>

        <aside className="space-y-4 self-start lg:sticky lg:top-6">
          <div className="os-card p-5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-xs font-medium text-[color:var(--text-3)]">Total{isForeign ? ` (${currency})` : ''}</p>
              <p className="text-xs text-[color:var(--text-3)]">
                {totals.vat_amount > 0 ? `incl. ${formatMoney(isForeign && hasValidQuote ? foreignTotals.vat_amount : totals.vat_amount, isForeign && hasValidQuote ? currency : 'GBP')} VAT` : 'No VAT'}
              </p>
            </div>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">
              {isForeign ? (hasValidQuote ? formatMoney(foreignTotals.total, currency) : `${currency} ?`) : formatMoney(totals.total, 'GBP')}
            </p>
            {isForeign ? <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{formatMoney(totals.total, 'GBP')} at 1 GBP = {fxQuote || '?'} {currency}</p> : null}
            {dueDate ? <p className="mt-2 text-sm text-[color:var(--text-2)]">Due {formatInvoiceDateSafe(dueDate)}</p> : null}

            {error ? <p className="mt-3 rounded-card bg-[var(--red-dim)] px-3 py-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

            <div className="mt-4 space-y-2">
              {isDraft || revising ? (
                <button type="button" onClick={() => void submitInvoice('send')} disabled={busy} className="btn btn-primary w-full justify-center">
                  {savingAs === 'send' ? 'Saving…' : revising ? 'Save revision and send' : 'Save and send'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void submitInvoice(initialInvoice ? 'edit' : 'draft')}
                disabled={busy}
                className="btn btn-ghost w-full justify-center"
              >
                {savingAs === 'draft' || savingAs === 'edit' ? 'Saving…' : revising ? 'Save revision' : initialInvoice ? 'Save changes' : 'Save as draft'}
              </button>
              {!initialInvoice ? (
                <button type="button" onClick={() => void submitInvoice('sent')} disabled={busy} className="btn btn-text w-full justify-center">
                  {savingAs === 'sent' ? 'Saving…' : 'Save as sent (sent outside the OS)'}
                </button>
              ) : (
                <Link href={`/invoicing/${initialInvoice.id}`} className="btn btn-text w-full justify-center">
                  Cancel
                </Link>
              )}
            </div>
            {isDraft ? (
              <p className="mt-3 text-xs text-[color:var(--text-3)]">Save and send opens the email with the PDF and pay link attached, ready to check and send.</p>
            ) : null}
          </div>

          <div className="os-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[color:var(--border)] px-5 py-3">
              <p className="text-xs font-semibold text-[color:var(--text-2)]">Preview</p>
              <p className="text-xs text-[color:var(--text-3)]">What the client sees</p>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-5 text-[13px]">
              <InvoiceDocument
                invoice={{
                  invoice_number: initialInvoice?.invoice_number ?? 'Number on save',
                  line_items: previewLines,
                  vat_rate: Number(vatRate) || 0,
                  currency: isForeign && hasValidQuote ? currency : 'GBP',
                  issue_date: issueDate,
                  due_date: dueDate || null,
                  po_number: poNumber || null,
                  notes: notes || null,
                  vat_note: vatNote || null,
                }}
                billTo={previewBillTo}
                companySettings={companySettings}
                totals={previewTotals}
                amountPaid={0}
                balance={previewTotals.total}
                heading
              />
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
