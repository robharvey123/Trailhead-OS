import { randomBytes } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { appOrigin } from '@/lib/site'
import { logInvoiceEvent } from '@/lib/invoices/events'

/**
 * The client invoice page link (/pay/<token>). Writes use the service-role
 * client: callers authorise first (OS routes check the session can read the
 * invoice through RLS).
 */

/** 32 random bytes as base64url: always 43 characters. */
export const INVOICE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function invoicePayUrl(token: string): string {
  return `${appOrigin()}/pay/${token}`
}

export type InvoiceLinkResult =
  | { ok: true; url: string; token: string; already: boolean }
  | { ok: false; error: string }

/**
 * Make sure the invoice has a live client link. Sharing the link sends the
 * invoice, so a draft moves to sent (with sent_at), the same way publishing a
 * quote does. Idempotent: an existing link is returned unless regenerate is asked.
 */
export async function ensureInvoiceLink(invoiceId: string, options: { regenerate?: boolean } = {}): Promise<InvoiceLinkResult> {
  const { data, error } = await supabaseService
    .from('invoices')
    .select('id, status, public_token, sent_at, line_items')
    .eq('id', invoiceId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; status: string; public_token: string | null; sent_at: string | null; line_items: unknown[] | null }>()
  if (error) throw new Error(error.message || 'Failed to load invoice')
  if (!data) return { ok: false, error: 'Invoice not found.' }
  if (data.status === 'cancelled') return { ok: false, error: 'This invoice is cancelled, so it cannot be shared.' }
  if (!data.line_items || data.line_items.length === 0) return { ok: false, error: 'Add at least one line item first.' }

  if (data.public_token && !options.regenerate) {
    return { ok: true, url: invoicePayUrl(data.public_token), token: data.public_token, already: true }
  }

  const token = randomBytes(32).toString('base64url')
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { public_token: token, published_at: now }
  if (data.status === 'draft') patch.status = 'sent'
  if (!data.sent_at) patch.sent_at = now

  const { error: updateError } = await supabaseService.from('invoices').update(patch).eq('id', invoiceId)
  if (updateError) throw new Error(updateError.message || 'Failed to create the invoice link')

  await logInvoiceEvent(invoiceId, 'published', { regenerated: Boolean(data.public_token) })
  return { ok: true, url: invoicePayUrl(token), token, already: false }
}

/** Kill the link. The page then answers with the same 404 as any bad token. */
export async function revokeInvoiceLink(invoiceId: string): Promise<{ revoked: boolean }> {
  const { data, error } = await supabaseService
    .from('invoices')
    .update({ public_token: null, published_at: null })
    .eq('id', invoiceId)
    .not('public_token', 'is', null)
    .select('id')
  if (error) throw new Error(error.message || 'Failed to revoke link')
  const revoked = Boolean(data && data.length > 0)
  if (revoked) await logInvoiceEvent(invoiceId, 'revoked')
  return { revoked }
}

export async function setAutoReminders(invoiceId: string, enabled: boolean): Promise<void> {
  const { error } = await supabaseService.from('invoices').update({ auto_reminders: enabled }).eq('id', invoiceId)
  if (error) throw new Error(error.message || 'Failed to update reminders')
}
