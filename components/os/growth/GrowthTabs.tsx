import Link from 'next/link'

const TABS = [
  { href: '/growth/search', label: 'Overview' },
  { href: '/growth/visitors', label: 'Visitors' },
  { href: '/growth/plan', label: 'Weekly plan' },
  { href: '/growth/fixes', label: 'Fixes' },
  { href: '/growth/research', label: 'Research' },
  { href: '/growth', label: 'Sites' },
] as const

export type GrowthTab = (typeof TABS)[number]['href']

/** The tab strip across the Growth pages: how the sites are doing in Google, who visits them, what to fix, what to target next, the sites themselves. */
export default function GrowthTabs({ active, waiting = 0 }: { active: GrowthTab; waiting?: number }) {
  return (
    <nav className="flex flex-wrap gap-2 pb-3" aria-label="Growth">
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
          {t.href === '/growth/fixes' && waiting > 0 ? (
            <span className="ml-2 rounded-chip bg-[var(--red-dim)] px-1.5 text-xs font-semibold text-[var(--red-strong)]">{waiting}</span>
          ) : null}
        </Link>
      ))}
    </nav>
  )
}
