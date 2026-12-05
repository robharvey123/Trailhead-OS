import type { Posting } from '../ledger'
import { DIMENSIONS, type DimensionFilter } from './dimensions'
import type { Range } from './period'

/** Where a posting came from, as a link. */
export function sourceHref(p: Pick<Posting, 'source'>): string | null {
  switch (p.source.kind) {
    case 'invoice':
      return `/invoicing/${p.source.id}`
    case 'expense':
      return `/expenses/${p.source.id}`
    case 'journal':
      return `/books/journals#${p.source.id}`
    case 'bank':
      return '/expenses/bank?tab=all'
    case 'bill':
      return `/books/bills#${p.source.id}`
    case 'asset':
    case 'adjustment':
      return `/books/year-end#${p.source.id}`
    default:
      return null
  }
}

export const SOURCE_LABEL: Record<Posting['source']['kind'], string> = {
  invoice: 'Invoice',
  payment: 'Payment',
  expense: 'Expense',
  bank: 'Bank',
  journal: 'Journal',
  currency: 'Currency',
  bill: 'Bill',
  asset: 'Fixed asset',
  adjustment: 'Adjustment',
}

/** An account's postings over a period. */
export const accountHref = (code: string, from: string, to: string) => `/books/accounts/${encodeURIComponent(code)}?from=${from}&to=${to}`

export interface LedgerFilter {
  account?: string
  party?: string
  /** Only income or only cost accounts. */
  type?: 'income' | 'expense'
  /** Words to find in the description or party. */
  q?: string
  /** Client, engagement, project or workstream. */
  dims?: DimensionFilter
}

/** The general ledger report, narrowed to a period and a filter. */
export function ledgerHref(range: Pick<Range, 'from' | 'to'>, filter: LedgerFilter): string {
  const params = new URLSearchParams({ period: 'custom', from: range.from, to: range.to, ref: range.to })
  if (filter.account) params.set('account', filter.account)
  if (filter.party) params.set('party', filter.party)
  if (filter.type) params.set('type', filter.type)
  if (filter.q) params.set('q', filter.q)
  for (const d of DIMENSIONS) {
    const v = filter.dims?.[d]
    if (v) params.set(d, v)
  }
  return `/books/reports/general-ledger?${params.toString()}`
}
