import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getAccountById } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { createInvoice } from '@/lib/db/invoices'
import { getQuoteById, updateQuote } from '@/lib/db/quotes'
import { deriveInvoiceBillTo } from '@/lib/invoice-bill-to'
import { loadAccountsContact } from '@/lib/invoices/accounts-contact'
import { getAcceptedSelection } from '@/lib/quotes/publish'

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) {
    return auth.response
  }

  const { id } = await params

  try {
    const quote = await getQuoteById(id, auth.supabase)

    if (!quote) {
      return NextResponse.json({ error: 'Quote not found' }, { status: 404 })
    }

    if (quote.status === 'converted' && quote.converted_invoice_id) {
      return NextResponse.json({ invoice_id: quote.converted_invoice_id })
    }

    // When the client accepted a selection (online or recorded manually), invoice
    // exactly that: selected + required + included. Otherwise every line, as before.
    const accepted = await getAcceptedSelection(quote.id)
    // Monthly lines are billed by the quote's retainer, never on this one-off invoice.
    const invoiceLines = (accepted ? quote.line_items.filter((item) => accepted.ids.has(item.id)) : quote.line_items).filter(
      (item) => item.billing !== 'monthly'
    )
    if (invoiceLines.length === 0) {
      return NextResponse.json(
        { error: 'Every line on this quote is monthly. Its retainer raises the invoices each month (see Retainers).' },
        { status: 400 }
      )
    }

    const [account, contact] = await Promise.all([
      quote.account_id ? getAccountById(quote.account_id, auth.supabase).catch(() => null) : null,
      quote.contact_id ? getContactById(quote.contact_id, auth.supabase).catch(() => null) : null,
    ])
    const accountsContact = await loadAccountsContact(account, auth.supabase).catch(() => null)
    const billTo = deriveInvoiceBillTo(account, contact, accountsContact)

    const invoice = await createInvoice(
      {
        account_id: quote.account_id ?? null,
        contact_id: quote.contact_id ?? null,
        workstream_id: quote.workstream_id ?? null,
        status: 'draft',
        issue_date: new Date().toISOString().slice(0, 10),
        due_date: null,
        line_items: invoiceLines.map((item) => ({
          id: item.id,
          description: item.description,
          qty: item.qty,
          unit_price: item.unit_price,
        })),
        vat_rate: quote.vat_rate,
        bill_to_name: billTo.bill_to_name,
        bill_to_address: billTo.bill_to_address,
        bill_to_city: billTo.bill_to_city,
        bill_to_postcode: billTo.bill_to_postcode,
        bill_to_country: billTo.bill_to_country,
        bill_to_email: billTo.bill_to_email,
        bill_to_phone: billTo.bill_to_phone,
        bill_to_vat_number: billTo.bill_to_vat_number,
        bill_to_company_number: billTo.bill_to_company_number,
        notes: [quote.payment_terms, quote.notes].filter(Boolean).join('\n\n') || null,
      },
      auth.supabase
    )

    await updateQuote(
      quote.id,
      {
        status: 'converted',
        converted_invoice_id: invoice.id,
      },
      auth.supabase
    )

    return NextResponse.json({ invoice_id: invoice.id })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to convert quote' },
      { status: 500 }
    )
  }
}
