// Revising a sent invoice: keep a copy of the version being replaced and log it.
// Server only.

import { supabaseService } from '@/lib/supabase/service'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { calculateTotals, type Invoice } from '@/lib/types'

export interface InvoiceRevisionRow {
  id: string
  invoice_id: string
  revision: number
  total: number | null
  snapshot: Invoice
  created_at: string
}

/**
 * Store the current version and return the next revision number. Returns null
 * if the revisions table is not there yet (migration not run), in which case
 * the edit still saves, just without history.
 */
export async function archiveCurrentVersion(existing: Invoice): Promise<number | null> {
  const current = existing.revision ?? 1
  const total = calculateTotals(existing.line_items ?? [], existing.vat_rate ?? 0).total
  const { error } = await supabaseService
    .from('invoice_revisions')
    .upsert({ invoice_id: existing.id, revision: current, total, snapshot: existing }, { onConflict: 'invoice_id,revision' })
  if (error) {
    console.error('[invoice] could not store revision', error.message)
    return null
  }
  return current + 1
}

export async function logRevision(existing: Invoice, updated: Invoice, fields: string[]): Promise<void> {
  const before = calculateTotals(existing.line_items ?? [], existing.vat_rate ?? 0).total
  const after = calculateTotals(updated.line_items ?? [], updated.vat_rate ?? 0).total
  await logInvoiceEvent(updated.id, 'revised', {
    revision: updated.revision ?? null,
    fields,
    previous_total: before,
    total: after,
  })
}

export async function listInvoiceRevisions(invoiceId: string): Promise<InvoiceRevisionRow[]> {
  const { data, error } = await supabaseService
    .from('invoice_revisions')
    .select('id, invoice_id, revision, total, snapshot, created_at')
    .eq('invoice_id', invoiceId)
    .order('revision', { ascending: false })
  if (error) return []
  return (data ?? []) as InvoiceRevisionRow[]
}
