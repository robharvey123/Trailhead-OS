// Rules for archiving and deleting quotes, shared by the OS routes, the quote
// pages and the Cowork/MCP delete_quote tool. Pure, so it is unit tested.
//
// Archive: any quote. It leaves the default list and the "awaiting reply"
// numbers, keeps its client link, acceptance and invoice link, and can be
// restored. Delete: a soft delete (deleted_at), refused once a quote has been
// accepted or is tied to an invoice, because that history feeds revenue and
// the invoice trail. Those can be archived instead.

import type { Quote } from '@/lib/types'

type DeleteCheck = Pick<Quote, 'quote_number' | 'status'> & { converted_invoice_id?: string | null }

/** Why the quote cannot be deleted, or null when it can. */
export function quoteDeleteBlock(quote: DeleteCheck): string | null {
  if (quote.status === 'accepted' || quote.status === 'converted' || quote.converted_invoice_id) {
    const what = quote.converted_invoice_id && quote.status !== 'converted' ? 'linked to an invoice' : quote.status
    return `Quote ${quote.quote_number} is ${what} and cannot be deleted.`
  }
  return null
}

/** Short reason for the UI when delete is not offered. */
export function quoteDeleteHint(quote: DeleteCheck): string | null {
  if (!quoteDeleteBlock(quote)) return null
  return quote.status === 'converted' || quote.converted_invoice_id ? 'Invoiced quotes can be archived, not deleted' : 'Accepted quotes can be archived, not deleted'
}
