// Keeps the bank feed honest when the ledger side of a match goes away.
//
// A matched bank line carries invoice_id and review_status 'matched'; the
// invoice payment it settled carries bank_transaction_id. When the payment is
// deleted, or its invoice is deleted, the bank line has to go back to 'new' so
// it can be matched again. The database triggers in
// 20261205160000_bank_line_unmatch.sql do the same thing for any write that
// bypasses this code (SQL editor, scripts); running both is harmless.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { deletePayment } from '@/lib/db/invoice-payments'

/** The columns that put a bank line back in the "to review" queue. */
export const UNMATCHED_BANK_LINE = {
  review_status: 'new',
  invoice_id: null,
  review_note: null,
  reviewed_at: null,
} as const

// Bank data is admin-only under RLS, and a payment can be deleted from a
// session that cannot see the feed, so the reset runs with the service role.
function bankClient(client?: SupabaseClient): SupabaseClient {
  return client ?? (createAdminClient() as unknown as SupabaseClient)
}

/**
 * After an invoice payment is deleted, release the bank line it settled.
 * Releases the linked line (bank_transaction_id) when it still points at the
 * payment's invoice, plus any line matched to that invoice that no remaining
 * payment claims (an older match recorded without the link).
 */
export async function releaseBankLinesForDeletedPayment(
  payment: { invoice_id: string; bank_transaction_id: string | null },
  client?: SupabaseClient
): Promise<void> {
  const supabase = bankClient(client)

  if (payment.bank_transaction_id) {
    const { error } = await supabase
      .from('bank_transactions')
      .update(UNMATCHED_BANK_LINE)
      .eq('id', payment.bank_transaction_id)
      .eq('review_status', 'matched')
      .eq('invoice_id', payment.invoice_id)
    if (error) throw new Error(`Payment deleted, but the bank line could not be unmatched: ${error.message}`)
  }

  const [{ data: lines, error: linesError }, { data: claimed, error: claimedError }] = await Promise.all([
    supabase.from('bank_transactions').select('id').eq('review_status', 'matched').eq('invoice_id', payment.invoice_id),
    supabase.from('invoice_payments').select('bank_transaction_id').eq('invoice_id', payment.invoice_id).not('bank_transaction_id', 'is', null),
  ])
  if (linesError || claimedError) return
  const claimedIds = new Set(((claimed ?? []) as Array<{ bank_transaction_id: string }>).map((p) => p.bank_transaction_id))
  const orphans = ((lines ?? []) as Array<{ id: string }>).map((l) => l.id).filter((id) => !claimedIds.has(id))
  if (orphans.length === 0) return
  const { error } = await supabase.from('bank_transactions').update(UNMATCHED_BANK_LINE).in('id', orphans).eq('review_status', 'matched')
  if (error) throw new Error(`Payment deleted, but the bank line could not be unmatched: ${error.message}`)
}

/**
 * Before an invoice is soft-deleted, take its bank lines back to the feed:
 * matched lines return to 'new', suggestions pointing at it are dropped, and
 * its payments let go of their bank lines so the lines can settle another
 * invoice (the unique index would otherwise block the new match).
 */
export async function releaseBankLinesForInvoice(invoiceId: string, client?: SupabaseClient): Promise<void> {
  const supabase = bankClient(client)

  const { error: payError } = await supabase
    .from('invoice_payments')
    .update({ bank_transaction_id: null })
    .eq('invoice_id', invoiceId)
    .not('bank_transaction_id', 'is', null)
  if (payError) throw new Error(`Could not unlink the invoice's bank payments: ${payError.message}`)

  const { error: lineError } = await supabase
    .from('bank_transactions')
    .update(UNMATCHED_BANK_LINE)
    .eq('invoice_id', invoiceId)
    .eq('review_status', 'matched')
  if (lineError) throw new Error(`Could not unmatch the invoice's bank lines: ${lineError.message}`)

  const { error: suggestError } = await supabase
    .from('bank_transactions')
    .update({ suggested_invoice_id: null })
    .eq('suggested_invoice_id', invoiceId)
  if (suggestError) throw new Error(`Could not clear bank suggestions for the invoice: ${suggestError.message}`)
}

/**
 * Undo an invoice match from the bank side: delete the payment the match
 * recorded (which re-derives the invoice status) and put the line back in
 * the feed. Pass the service-role client.
 */
export async function unmatchBankLine(
  bankTransactionId: string,
  client: SupabaseClient
): Promise<{ deleted_payments: number; invoice_ids: string[] }> {
  const { data: payments, error } = await client
    .from('invoice_payments')
    .select('id, invoice_id')
    .eq('bank_transaction_id', bankTransactionId)
  if (error) throw new Error(error.message)
  const rows = (payments ?? []) as Array<{ id: string; invoice_id: string }>
  for (const p of rows) await deletePayment(p.id, client)

  const { error: upErr } = await client.from('bank_transactions').update(UNMATCHED_BANK_LINE).eq('id', bankTransactionId).eq('review_status', 'matched')
  if (upErr) throw new Error(upErr.message)
  return { deleted_payments: rows.length, invoice_ids: [...new Set(rows.map((p) => p.invoice_id))] }
}
