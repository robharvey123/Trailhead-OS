import { isVatCode } from '@/lib/books/books'
import { NextRequest, NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@/lib/supabase/server'
import { getApiKeyAuth } from '@/lib/api/auth'
import { getAccountById } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { getInvoiceById, updateInvoice } from '@/lib/db/invoices'
import { parseInvoiceRemittanceChoice } from '@/lib/db/remittance-accounts'
import { deriveInvoiceBillTo } from '@/lib/invoice-bill-to'
import { loadAccountsContact } from '@/lib/invoices/accounts-contact'
import { parsePaymentChoices } from '@/lib/invoices/payment-choices'
import { canReviseInvoice, changedRevisionFields } from '@/lib/invoices/revision-rules'
import { archiveCurrentVersion, logRevision } from '@/lib/invoices/revisions'
import { listPayments } from '@/lib/db/invoice-payments'
import { parseInvoiceCurrencyFields, CoworkApiError } from '@/lib/cowork-api'
import { calculateTotals, type InvoiceStatus, type LineItem } from '@/lib/types'

// paid / part_paid are derived from the payments ledger, never set directly.
const SETTABLE_STATUSES = new Set<InvoiceStatus>(['draft', 'sent', 'overdue', 'cancelled'])

async function getAuthenticatedSupabase() {
  const apiKeyAuth = await getApiKeyAuth()
  if (apiKeyAuth) {
    return { supabase: apiKeyAuth.supabase, response: null }
  }

  const supabase = await createSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return {
      supabase,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }

  return { supabase, response: null }
}

function sanitizeText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function sanitizeLineItems(value: unknown): LineItem[] | null {
  if (!Array.isArray(value)) {
    return null
  }

  const items = value
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null
      }

      const record = item as Record<string, unknown>
      const description = sanitizeText(record.description) ?? ''
      const qty = Number(record.qty)
      const unitPrice = Number(record.unit_price)

      if (!description || !Number.isFinite(qty) || qty < 1 || !Number.isFinite(unitPrice) || unitPrice < 0) {
        return null
      }

      return {
        id:
          typeof record.id === 'string' && record.id.trim()
            ? record.id
            : crypto.randomUUID(),
        description,
        qty,
        unit_price: unitPrice,
      }
    })
    .filter((item): item is LineItem => item !== null)

  return items.length ? items : null
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthenticatedSupabase()
  if (auth.response) {
    return auth.response
  }

  const { id } = await params

  try {
    const invoice = await getInvoiceById(id, auth.supabase)
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    return NextResponse.json({ invoice })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load invoice' },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthenticatedSupabase()
  if (auth.response) {
    return auth.response
  }

  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const patch: Record<string, unknown> = {}
  const existing = await getInvoiceById(id, auth.supabase)

  if (!existing) {
    return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
  }

  if (body.contact_id !== undefined) {
    if (body.contact_id !== null && typeof body.contact_id !== 'string') {
      return NextResponse.json(
        { error: 'contact_id must be a string or null' },
        { status: 400 }
      )
    }
    patch.contact_id = body.contact_id
  }

  if (body.account_id !== undefined) {
    if (body.account_id !== null && typeof body.account_id !== 'string') {
      return NextResponse.json(
        { error: 'account_id must be a string or null' },
        { status: 400 }
      )
    }
    patch.account_id = body.account_id
  }

  if (body.workstream_id !== undefined) {
    if (body.workstream_id !== null && typeof body.workstream_id !== 'string') {
      return NextResponse.json(
        { error: 'workstream_id must be a string or null' },
        { status: 400 }
      )
    }
    patch.workstream_id = body.workstream_id
  }

  if (body.pricing_tier_id !== undefined) {
    return NextResponse.json(
      { error: 'pricing_tier_id is no longer supported on invoices' },
      { status: 400 }
    )
  }

  if (body.status !== undefined) {
    if (body.status === 'paid' || body.status === 'part_paid') {
      return NextResponse.json(
        { error: 'Record a payment instead of setting this status directly.' },
        { status: 409 }
      )
    }
    if (typeof body.status !== 'string' || !SETTABLE_STATUSES.has(body.status as InvoiceStatus)) {
      return NextResponse.json(
        { error: 'Invalid invoice status' },
        { status: 400 }
      )
    }

    patch.status = body.status
  }

  if (body.issue_date !== undefined) {
    patch.issue_date = typeof body.issue_date === 'string' ? body.issue_date : null
  }

  if (body.due_date !== undefined) {
    if (body.due_date !== null && typeof body.due_date !== 'string') {
      return NextResponse.json(
        { error: 'due_date must be a string or null' },
        { status: 400 }
      )
    }
    patch.due_date = body.due_date
  }

  if (body.vat_rate !== undefined) {
    const vatRate = Number(body.vat_rate)
    if (!Number.isFinite(vatRate)) {
      return NextResponse.json({ error: 'vat_rate must be numeric' }, { status: 400 })
    }
    patch.vat_rate = vatRate
  }

  if (body.notes !== undefined) {
    patch.notes = sanitizeText(body.notes)
  }

  if (body.is_recurring !== undefined) {
    patch.is_recurring = body.is_recurring === true
  }

  if (body.recurring_interval !== undefined) {
    if (body.recurring_interval !== null && body.recurring_interval !== 'month' && body.recurring_interval !== 'year') {
      return NextResponse.json({ error: 'recurring_interval must be month, year, or null' }, { status: 400 })
    }
    patch.recurring_interval = body.recurring_interval
  }

  if (body.next_invoice_date !== undefined) {
    patch.next_invoice_date = body.next_invoice_date === null ? null : String(body.next_invoice_date)
  }

  const accountIdChanged = body.account_id !== undefined
  const contactIdChanged = body.contact_id !== undefined
  const billToFieldKeys = [
    'bill_to_name',
    'bill_to_address',
    'bill_to_city',
    'bill_to_postcode',
    'bill_to_country',
    'bill_to_email',
    'bill_to_phone',
    'bill_to_vat_number',
    'bill_to_company_number',
  ] as const
  const hasBillToPatch = billToFieldKeys.some((key) => key in body)

  if (accountIdChanged || contactIdChanged || hasBillToPatch) {
    const nextAccountId = (patch.account_id as string | null | undefined) ?? existing.account_id
    const nextContactId = (patch.contact_id as string | null | undefined) ?? existing.contact_id
    const [account, contact] = await Promise.all([
      nextAccountId ? getAccountById(nextAccountId, auth.supabase).catch(() => null) : null,
      nextContactId ? getContactById(nextContactId, auth.supabase).catch(() => null) : null,
    ])
    const accountsContact = await loadAccountsContact(account, auth.supabase).catch(() => null)
    const derivedBillTo = deriveInvoiceBillTo(account, contact, accountsContact)

    if (body.bill_to_name !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_name = sanitizeText(body.bill_to_name) ?? derivedBillTo.bill_to_name
    }
    if (body.bill_to_address !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_address = sanitizeText(body.bill_to_address) ?? derivedBillTo.bill_to_address
    }
    if (body.bill_to_city !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_city = sanitizeText(body.bill_to_city) ?? derivedBillTo.bill_to_city
    }
    if (body.bill_to_postcode !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_postcode = sanitizeText(body.bill_to_postcode) ?? derivedBillTo.bill_to_postcode
    }
    if (body.bill_to_country !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_country = sanitizeText(body.bill_to_country) ?? derivedBillTo.bill_to_country
    }
    if (body.bill_to_email !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_email = sanitizeText(body.bill_to_email) ?? derivedBillTo.bill_to_email
    }
    if (body.bill_to_phone !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_phone = sanitizeText(body.bill_to_phone) ?? derivedBillTo.bill_to_phone
    }
    if (body.bill_to_vat_number !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_vat_number = sanitizeText(body.bill_to_vat_number) ?? derivedBillTo.bill_to_vat_number
    }
    if (body.bill_to_company_number !== undefined || accountIdChanged || contactIdChanged) {
      patch.bill_to_company_number = sanitizeText(body.bill_to_company_number) ?? derivedBillTo.bill_to_company_number
    }
  }

  if (body.po_number !== undefined) {
    patch.po_number = sanitizeText(body.po_number)
  }
  if (body.vat_note !== undefined) {
    patch.vat_note = sanitizeText(body.vat_note)
  }
  Object.assign(patch, parsePaymentChoices(body))
  if (body.vat_code !== undefined) {
    if (body.vat_code !== null && !isVatCode(body.vat_code)) {
      return NextResponse.json({ error: 'Invalid VAT treatment' }, { status: 400 })
    }
    patch.vat_code = body.vat_code
  }

  if (body.line_items !== undefined) {
    const lineItems = sanitizeLineItems(body.line_items)
    if (!lineItems) {
      return NextResponse.json(
        { error: 'At least one valid line item is required' },
        { status: 400 }
      )
    }
    patch.line_items = lineItems
  }

  // Currency + FX. Frozen once the invoice leaves draft (409); the currency itself
  // can't be switched on an existing invoice (line items don't convert).
  if (body.currency !== undefined || body.fx_rate_quote !== undefined || body.fx_rate_to_gbp !== undefined) {
    if (existing.status !== 'draft') {
      return NextResponse.json({ error: 'Currency and FX rate are frozen once an invoice leaves draft.' }, { status: 409 })
    }
    let cf
    try {
      cf = parseInvoiceCurrencyFields({ ...body, currency: body.currency ?? existing.currency })
    } catch (e) {
      if (e instanceof CoworkApiError) return NextResponse.json({ error: e.message }, { status: e.status })
      throw e
    }
    const existingCurrency = (existing.currency as string | null) ?? 'GBP'
    if (cf.currency !== existingCurrency) {
      return NextResponse.json(
        { error: `Cannot change an invoice from ${existingCurrency} to ${cf.currency}; line items do not convert. Raise a new ${cf.currency} invoice instead.` },
        { status: 409 }
      )
    }
    patch.currency = cf.currency
    patch.fx_rate_to_gbp = cf.fx_rate_to_gbp
    patch.fx_rate_quote = cf.fx_rate_quote
    patch.fx_rate_date = cf.fx_rate_date
    patch.fx_rate_source = cf.fx_rate_source
  }

  // Which bank account prints. Checked against the invoice's (possibly just
  // patched) currency so an account from another currency can never print.
  if (body.remittance_account_id !== undefined) {
    const currency = (patch.currency as string | undefined) ?? (existing.currency as string | null) ?? 'GBP'
    const choice = await parseInvoiceRemittanceChoice(body.remittance_account_id, currency, auth.supabase)
    if (!choice.ok) {
      return NextResponse.json({ error: choice.error }, { status: 400 })
    }
    patch.remittance_account_id = choice.value
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'No changes supplied' }, { status: 400 })
  }

  const nextLineItems = (patch.line_items as LineItem[] | undefined) ?? undefined
  const nextVatRate = typeof patch.vat_rate === 'number' ? patch.vat_rate : undefined
  if (nextLineItems || nextVatRate !== undefined) {
    const totals = calculateTotals(
      nextLineItems ?? [],
      nextVatRate ?? 0
    )
    if (!Number.isFinite(totals.total)) {
      return NextResponse.json({ error: 'Invalid invoice totals' }, { status: 400 })
    }
  }

  // Changing a sent invoice is a revision: same number and client link, the
  // old version kept in invoice_revisions. Money can't change once anything is
  // paid against it.
  const revisionFields = existing.status !== 'draft'
    ? changedRevisionFields(existing as unknown as Record<string, unknown>, patch)
    : []
  if (revisionFields.length > 0) {
    const payments = await listPayments(id, auth.supabase).catch(() => [])
    const amountPaid = payments.reduce((sum, p) => sum + Number(p.amount), 0)
    if (canReviseInvoice(existing.status, amountPaid)) {
      const next = await archiveCurrentVersion(existing)
      if (next) patch.revision = next
      // A revision that moves the due date into the future is no longer overdue.
      const due = (patch.due_date as string | null | undefined) ?? existing.due_date
      const today = new Date().toISOString().slice(0, 10)
      if ((patch.status ?? existing.status) === 'overdue' && due && due >= today) patch.status = 'sent'
    } else if (amountPaid > 0.005 && (revisionFields.includes('line_items') || revisionFields.includes('vat_rate'))) {
      return NextResponse.json(
        { error: 'This invoice has payments against it, so its amounts can no longer change. Cancel it and raise a new one.' },
        { status: 409 }
      )
    }
  }

  try {
    let invoice
    try {
      invoice = await updateInvoice(id, patch, auth.supabase)
    } catch (error) {
      // Revision column not there yet: save the edit without the number bump.
      if ('revision' in patch && error instanceof Error && /revision/.test(error.message)) {
        delete patch.revision
        invoice = await updateInvoice(id, patch, auth.supabase)
      } else {
        throw error
      }
    }
    if (revisionFields.length > 0 && 'revision' in patch) {
      await logRevision(existing, invoice, revisionFields).catch(() => undefined)
    }
    return NextResponse.json({ invoice })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update invoice' },
      { status: 500 }
    )
  }
}
