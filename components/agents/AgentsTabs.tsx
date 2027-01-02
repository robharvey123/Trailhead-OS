import Link from 'next/link'

const TABS = [
  { href: '/agents/command', label: 'Command centre' },
  { href: '/agents', label: 'Overview' },
  { href: '/agents/approvals', label: 'Approvals' },
  { href: '/agents/runs', label: 'Runs' },
  { href: '/agents/scorecard', label: 'Scorecard' },
] as const

/** The tab strip across the Agents pages. */
export default function AgentsTabs({ active, pending }: { active: (typeof TABS)[number]['href'] | null; pending?: number }) {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Agents">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={active === t.href ? 'page' : undefined}
          className={`rounded-pill border px-4 py-2 text-sm transition ${
            active === t.href
              ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
              : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
          }`}
        >
          {t.label}
          {t.href === '/agents/approvals' && pending ? (
            <span className="ml-2 rounded-pill bg-[var(--amber-dim)] px-2 py-0.5 text-xs font-semibold text-[color:var(--amber-strong)]">{pending}</span>
          ) : null}
        </Link>
      ))}
    </nav>
  )
}
