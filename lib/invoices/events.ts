import { supabaseService } from '@/lib/supabase/service'
import { notifyRob } from '@/lib/quotes/notify'
import { viewerHash } from '@/lib/quotes/events'
import type { InvoiceEvent, InvoiceEventType, InvoiceReminderStage } from '@/lib/types'

/** Server-only writes to the invoice activity trail (service role). Best effort. */
export async function logInvoiceEvent(
  invoiceId: string,
  type: InvoiceEventType,
  meta: Record<string, unknown> = {},
  stage: InvoiceReminderStage | null = null
): Promise<void> {
  const { error } = await supabaseService.from('invoice_events').insert({ invoice_id: invoiceId, type, meta, stage })
  if (error) console.error(`[invoice] failed to log ${type} event`, error.message)
}

export async function listInvoiceEvents(invoiceId: string): Promise<InvoiceEvent[]> {
  const { data, error } = await supabaseService
    .from('invoice_events')
    .select('id, invoice_id, type, stage, meta, created_at')
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: false })
    .limit(50)
  // The table may not exist until the migration is run.
  if (error) return []
  return (data ?? []) as InvoiceEvent[]
}

const VIEW_DEDUPE_MS = 30 * 60 * 1000

/**
 * Record one client view of the invoice page. The same viewer within 30
 * minutes counts once; the first ever view tells Rob. Logged-in OS users are
 * skipped by the caller.
 */
export async function recordInvoiceView(input: {
  invoiceId: string
  token: string
  ip: string
  invoiceNumber: string
  client: string | null
}): Promise<void> {
  try {
    const ipHash = viewerHash(input.ip, input.token)
    const since = new Date(Date.now() - VIEW_DEDUPE_MS).toISOString()
    const { data: recent } = await supabaseService
      .from('invoice_events')
      .select('id')
      .eq('invoice_id', input.invoiceId)
      .eq('type', 'viewed')
      .eq('meta->>ip_hash', ipHash)
      .gte('created_at', since)
      .limit(1)
    if (recent && recent.length > 0) return

    await logInvoiceEvent(input.invoiceId, 'viewed', { ip_hash: ipHash })

    const now = new Date().toISOString()
    const { count } = await supabaseService
      .from('invoice_events')
      .select('id', { count: 'exact', head: true })
      .eq('invoice_id', input.invoiceId)
      .eq('type', 'viewed')
    await supabaseService.from('invoices').update({ view_count: count ?? 1, last_viewed_at: now }).eq('id', input.invoiceId)

    const { data: first } = await supabaseService
      .from('invoices')
      .update({ first_viewed_at: now })
      .eq('id', input.invoiceId)
      .is('first_viewed_at', null)
      .select('id')
    if (first && first.length > 0) {
      const who = input.client ?? 'A client'
      await notifyRob({
        subject: `${who} opened invoice ${input.invoiceNumber}`,
        lines: [`${who} just opened invoice ${input.invoiceNumber} for the first time.`],
        osPath: `/invoicing/${input.invoiceId}`,
        pushTitle: `${who} opened ${input.invoiceNumber}`,
        pushBody: 'First view of the invoice page',
        tag: `invoice:${input.invoiceId}:opened`,
        category: 'push_invoices',
      })
    }
  } catch (err) {
    console.error('[invoice] failed to record view', err instanceof Error ? err.message : err)
  }
}
