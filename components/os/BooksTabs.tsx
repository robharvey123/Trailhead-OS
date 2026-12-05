import Link from 'next/link'

const TABS = [
  { href: '/books', label: 'Profit and loss' },
  { href: '/books/reports', label: 'Reports' },
  { href: '/books/charts', label: 'Charts' },
  { href: '/books/balance-sheet', label: 'Balance sheet' },
  { href: '/books/trial-balance', label: 'Trial balance' },
  { href: '/books/accounts', label: 'Accounts' },
  { href: '/books/journals', label: 'Journals' },
  { href: '/books/bills', label: 'Bills' },
  { href: '/books/aged', label: 'Aged and forecast' },
  { href: '/books/year-end', label: 'Year end' },
  { href: '/books/directors', label: 'Directors' },
  { href: '/books/payroll', label: 'Payroll' },
  { href: '/books/vat', label: 'VAT return' },
] as const

/** The tab strip across every Books page. */
export default function BooksTabs({ active }: { active: (typeof TABS)[number]['href'] }) {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Books">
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
        </Link>
      ))}
    </nav>
  )
}
