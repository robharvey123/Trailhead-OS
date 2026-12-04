import { supabaseService } from '@/lib/supabase/service'
import { INVOICE_TOKEN_RE } from '@/lib/invoices/links'
import { loadInvoiceBundle, type InvoiceBundle } from '@/lib/invoices/bundle'
import type { Invoice } from '@/lib/types'

/**
 * Resolve a client invoice link. Every failure (malformed, unknown, revoked,
 * deleted, draft, cancelled) returns null so the page answers with one 404.
 */
export async function getInvoiceByToken(token: string): Promise<Invoice | null> {
  if (!INVOICE_TOKEN_RE.test(token)) return null
  const { data, error } = await supabaseService
    .from('invoices')
    .select('*')
    .eq('public_token', token)
    .is('deleted_at', null)
    .maybeSingle()
  if (error || !data) return null
  const invoice = data as Invoice
  if (invoice.status === 'draft' || invoice.status === 'cancelled') return null
  return invoice
}

export async function getInvoiceContextByToken(token: string): Promise<InvoiceBundle | null> {
  const invoice = await getInvoiceByToken(token)
  if (!invoice) return null
  return loadInvoiceBundle(invoice, supabaseService)
}
