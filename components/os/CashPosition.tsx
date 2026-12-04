import Link from 'next/link'
import { formatCurrencyWithCode } from '@/lib/format'
import type { CashPosition as CashPositionData } from '@/lib/types'

function when(iso: string | null): string {
  if (!iso) return 'never'
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date(iso))
}

/** Live Revolut cash: balance per currency with 30-day money in and out. Owner/admin only. */
export default function CashPosition({ data }: { data: CashPositionData }) {
  const flowFor = (currency: string) => data.flows.find((f) => f.currency === currency)
  return (
    <section className="os-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="os-eyebrow">Cash</p>
          <h2 className="mt-2 os-section-title">Revolut balances</h2>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-[color:var(--text-3)]">Updated {when(data.syncedAt)}</span>
          <Link href="/expenses/bank" className="btn btn-ghost">
            {data.toReview > 0 ? `${data.toReview} to review` : 'Bank feed'}
          </Link>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.accounts.map((account, i) => {
          const flow = flowFor(account.currency)
          return (
            <div key={`${account.currency}-${i}`} className="rounded-card border border-[color:var(--border)] bg-[var(--surface)] p-4">
              <p className="text-xs text-[color:var(--text-3)]">{account.name ?? account.currency}</p>
              <p className="mt-1 text-2xl font-semibold text-[color:var(--text)]">{formatCurrencyWithCode(account.balance, account.currency)}</p>
              {flow ? (
                <p className="mt-2 text-xs text-[color:var(--text-2)]">
                  Last 30 days: <span className="font-medium text-[var(--emerald-strong)]">+{formatCurrencyWithCode(flow.in, flow.currency)}</span> in,{' '}
                  <span className="font-medium text-[color:var(--text)]">{formatCurrencyWithCode(flow.out, flow.currency)}</span> out
                </p>
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}
