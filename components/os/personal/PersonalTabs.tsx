import Link from 'next/link'

const TABS = [
  { href: '/personal', label: 'Overview' },
  { href: '/personal/transactions', label: 'Transactions' },
  { href: '/personal/accounts', label: 'Accounts' },
] as const

/** The tab strip across the Personal pages. */
export default function PersonalTabs({ active, dlaCount = 0 }: { active: (typeof TABS)[number]['href']; dlaCount?: number }) {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Personal">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`rounded-pill border px-4 py-2 text-sm transition ${
            active === t.href
              ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
              : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
          }`}
        >
          {t.label}
          {t.href === '/personal/transactions' && dlaCount > 0 ? <span className="ml-2 rounded-pill bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">{dlaCount}</span> : null}
        </Link>
      ))}
    </nav>
  )
}
