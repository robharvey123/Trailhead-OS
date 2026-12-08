import Link from 'next/link'
import { formatCurrencyWithCode } from '@/lib/format'
import type { CashPosition as CashPositionData } from '@/lib/types'

function when(iso: string | null): string {
  if (!iso) return 'never'
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date(iso))
}

type Account = CashPositionData['accounts'][number]

/**
 * One tile per currency that holds money. Flows are per currency, so showing a
 * tile per account repeated the same "last 30 days" line under every account in
 * that currency. Empty accounts with no movement fold into one line underneath.
 */
function groupByCurrency(data: CashPositionData) {
  const order: string[] = []
  const byCurrency = new Map<string, Account[]>()
  for (const account of data.accounts) {
    if (!byCurrency.has(account.currency)) {
      byCurrency.set(account.currency, [])
      order.push(account.currency)
    }
    byCurrency.get(account.currency)!.push(account)
  }

  const live: Array<{ currency: string; total: number; accounts: Account[]; flow: CashPositionData['flows'][number] | undefined }> = []
  const empty: Account[] = []
  for (const currency of order) {
    const accounts = byCurrency.get(currency)!
    const flow = data.flows.find((f) => f.currency === currency)
    const held = accounts.filter((a) => a.balance !== 0)
    const moved = Boolean(flow && (flow.in !== 0 || flow.out !== 0))
    if (held.length === 0 && !moved) {
      empty.push(...accounts)
      continue
    }
    // A currency with movement but nothing held still gets its tile: the flow is news.
    const shown = held.length ? held : accounts.slice(0, 1)
    empty.push(...accounts.filter((a) => !shown.includes(a)))
    live.push({ currency, total: shown.reduce((sum, a) => sum + a.balance, 0), accounts: shown, flow })
  }
  return { live, empty }
}

/** Live Revolut cash: balance per currency with 30-day money in and out. Owner/admin only. */
export default function CashPosition({ data }: { data: CashPositionData }) {
  const { live, empty } = groupByCurrency(data)

  return (
    <section className="@container os-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="os-eyebrow">Cash</p>
          <h2 className="mt-1 os-section-title">Revolut balances</h2>
          <p className="mt-0.5 text-xs text-[color:var(--text-3)]">Updated {when(data.syncedAt)}</p>
        </div>
        <Link href="/expenses/bank" className="btn btn-ghost btn-sm shrink-0">
          {data.toReview > 0 ? `${data.toReview} to review` : 'Bank feed'}
        </Link>
      </div>

      {live.length ? (
        <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-2 sm:gap-3">
          {live.map(({ currency, total, accounts, flow }) => (
            <div key={currency} className="min-w-0 rounded-card border border-[color:var(--border)] bg-[var(--surface)] px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-2xl font-semibold tracking-[-0.02em] text-[color:var(--text)]">{formatCurrencyWithCode(total, currency)}</p>
                <p className="truncate text-xs text-[color:var(--text-3)]">
                  {accounts.length > 1 ? `${accounts.length} accounts` : accounts[0]?.name ?? currency}
                </p>
              </div>
              {accounts.length > 1 ? (
                <p className="mt-1 text-xs text-[color:var(--text-2)]">
                  {accounts.map((a) => `${a.name ?? a.currency} ${formatCurrencyWithCode(a.balance, a.currency)}`).join(' · ')}
                </p>
              ) : null}
              {flow ? (
                <p className="mt-1 text-xs text-[color:var(--text-2)]">
                  30 days: <span className="font-medium text-[var(--emerald-strong)]">+{formatCurrencyWithCode(flow.in, flow.currency)}</span> in,{' '}
                  <span className="font-medium text-[color:var(--text)]">{formatCurrencyWithCode(flow.out, flow.currency)}</span> out
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-[color:var(--text-2)]">Every account is at zero.</p>
      )}

      {empty.length ? (
        <p className="mt-2 text-xs text-[color:var(--text-3)]">
          {empty.length === 1 ? '1 empty account' : `${empty.length} empty accounts`}:{' '}
          {empty.map((a) => `${a.name ?? a.currency} (${a.currency})`).join(', ')}
        </p>
      ) : null}
    </section>
  )
}
