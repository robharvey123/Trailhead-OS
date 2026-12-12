import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney, type QuoteLineItem } from '@/lib/types'
import { MANDATE_LABEL } from './data'

/** One row in a "Retainers" list on an engagement or project page. */
export interface RetainerLinkRow {
  kind: 'retainer' | 'proposal'
  id: string
  href: string
  title: string
  /** Total each month before VAT. */
  monthly: number
  /** Short status, e.g. "Active · Direct Debit active" or "Draft proposal QT-0008". */
  status: string
  tone: 'live' | 'waiting' | 'off'
}

function mandateNote(method: string, mandate: string | null): string {
  if (method !== 'direct_debit') return 'Bank transfer'
  if (!mandate) return 'No Direct Debit yet'
  return `Direct Debit ${(MANDATE_LABEL[mandate] ?? mandate.replaceAll('_', ' ')).toLowerCase()}`
}

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', active: 'Active', paused: 'Paused', cancelled: 'Cancelled' }
const QUOTE_LABEL: Record<string, string> = { draft: 'Draft proposal', review: 'Proposal in review', sent: 'Proposal sent' }

/**
 * Retainers billing for an engagement or project, plus proposals with monthly
 * lines that have not turned into a retainer yet (so a retainer waiting to be
 * sent shows up before it exists). Tolerant of the link SQL not being run.
 */
export async function listRetainerLinks(
  client: SupabaseClient,
  scope: { engagementId?: string | null; projectId?: string | null }
): Promise<RetainerLinkRow[]> {
  const ors: string[] = []
  if (scope.engagementId) ors.push(`engagement_id.eq.${scope.engagementId}`)
  if (scope.projectId) ors.push(`project_id.eq.${scope.projectId}`)
  if (ors.length === 0) return []
  const filter = ors.join(',')

  const [retainersRes, quotesRes] = await Promise.all([
    client
      .from('retainers')
      .select('id, title, status, collection_method, mandate_status, quote_id, retainer_lines(qty, unit_price)')
      .or(filter)
      .order('created_at', { ascending: false }),
    client
      .from('quotes')
      .select('id, quote_number, title, status, line_items')
      .or(filter)
      .is('deleted_at', null)
      .is('archived_at', null)
      .in('status', ['draft', 'review', 'sent'])
      .order('created_at', { ascending: false }),
  ])

  const rows: RetainerLinkRow[] = []
  const quoteIdsWithRetainer = new Set<string>()
  if (!retainersRes.error) {
    for (const r of (retainersRes.data ?? []) as Array<{
      id: string
      title: string
      status: string
      collection_method: string
      mandate_status: string | null
      quote_id: string | null
      retainer_lines: Array<{ qty: number; unit_price: number }> | null
    }>) {
      if (r.quote_id) quoteIdsWithRetainer.add(r.quote_id)
      const monthly = roundMoney((r.retainer_lines ?? []).reduce((sum, l) => sum + Number(l.qty) * Number(l.unit_price), 0))
      rows.push({
        kind: 'retainer',
        id: r.id,
        href: `/retainers/${r.id}`,
        title: r.title,
        monthly,
        status: r.status === 'active' ? `Active · ${mandateNote(r.collection_method, r.mandate_status)}` : (STATUS_LABEL[r.status] ?? r.status),
        tone: r.status === 'active' ? 'live' : r.status === 'cancelled' ? 'off' : 'waiting',
      })
    }
  }
  if (!quotesRes.error) {
    for (const q of (quotesRes.data ?? []) as Array<{ id: string; quote_number: string; title: string; status: string; line_items: QuoteLineItem[] | null }>) {
      if (quoteIdsWithRetainer.has(q.id)) continue
      const monthlyLines = (q.line_items ?? []).filter((l) => l.billing === 'monthly')
      if (monthlyLines.length === 0) continue
      rows.push({
        kind: 'proposal',
        id: q.id,
        href: `/quotes/${q.id}`,
        title: q.title,
        monthly: roundMoney(monthlyLines.reduce((sum, l) => sum + Number(l.qty) * Number(l.unit_price), 0)),
        status: `${QUOTE_LABEL[q.status] ?? 'Proposal'} ${q.quote_number}`,
        tone: 'waiting',
      })
    }
  }
  return rows
}
