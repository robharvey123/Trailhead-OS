import Link from 'next/link'
import { formatMoney } from '@/lib/money'
import type { RetainerLinkRow } from '@/lib/retainers/link-list'

const DOT: Record<RetainerLinkRow['tone'], string> = {
  live: 'bg-[var(--emerald)]',
  waiting: 'bg-[var(--amber)]',
  off: 'bg-[var(--text-3)]',
}

/** Retainers (and proposals that will become one) on an engagement or project. */
export default function RetainerLinkList({ rows, empty, flush = true }: { rows: RetainerLinkRow[]; empty: string; flush?: boolean }) {
  if (rows.length === 0) return <p className={flush ? 'px-5 pb-5 text-sm text-[color:var(--text-3)]' : 'text-sm text-[color:var(--text-3)]'}>{empty}</p>
  return (
    <ul className={flush ? 'divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]' : '-mx-1 divide-y divide-[color:var(--border)]'}>
      {rows.map((r) => (
        <li key={`${r.kind}-${r.id}`}>
          <Link href={r.href} className={`flex items-center gap-3 py-2.5 hover:bg-[var(--surface-2)] ${flush ? 'px-5' : 'px-1'}`}>
            <span className={`h-2 w-2 shrink-0 rounded-pill ${DOT[r.tone]}`} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-[color:var(--text)]">{r.title}</span>
              <span className="block text-xs text-[color:var(--text-3)]">{r.status}</span>
            </span>
            <span className="text-right text-sm font-semibold tabular-nums text-[color:var(--text)]">
              {formatMoney(r.monthly)}
              <span className="block text-[11px] font-normal text-[color:var(--text-3)]">a month</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
