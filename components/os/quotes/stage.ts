import type { QuoteStage } from '@/lib/quotes/list'

/** One colour per quote stage, used by the list and the quote page. Same palette as invoices. */
export const QUOTE_STAGE_PILL: Record<QuoteStage, string> = {
  draft: 'bg-[var(--grey-dim)] text-[color:var(--grey-strong)]',
  open: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  expired: 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]',
  accepted: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]',
  declined: 'bg-[var(--red-dim)] text-[color:var(--red-strong)]',
}
