import type { ListStage } from '@/lib/invoices/list'

/** One colour per invoice stage, used by the list and the invoice page. */
export const STAGE_PILL: Record<ListStage, string> = {
  draft: 'bg-[var(--grey-dim)] text-[color:var(--grey-strong)]',
  awaiting: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  overdue: 'bg-[var(--red-dim)] text-[color:var(--red-strong)]',
  paid: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]',
  cancelled: 'bg-[var(--grey-dim)] text-[color:var(--text-3)] line-through',
}
