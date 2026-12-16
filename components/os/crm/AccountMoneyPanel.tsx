'use client'

import { formatCurrency } from '@/lib/format'
import type { AccountMoney, IncomePoint } from '@/lib/crm/account-money'

const gbp = (n: number) => formatCurrency(Math.round(n), 'GBP')

function monthLabel(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** Running total of income as a small step area chart. */
function RunningTotal({ series }: { series: IncomePoint[] }) {
  const W = 240
  const H = 36
  const max = series[series.length - 1]?.cumulative || 1
  const step = series.length > 1 ? W / (series.length - 1) : W
  const pts = series.map((p, i) => [series.length > 1 ? i * step : W, H - 2 - (p.cumulative / max) * (H - 4)] as const)
  if (series.length === 1) pts.unshift([0, H - 2])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} L${W},${H} L0,${H} Z`
  const first = series[0]
  const last = series[series.length - 1]
  const title = series.map((p) => `${monthLabel(p.month)}: ${gbp(p.cumulative)}`).join('\n')
  return (
    <div className="mt-2.5">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-9 w-full" role="img" aria-label={`Income running total, ${gbp(last.cumulative)} since ${monthLabel(first.month)}`}>
        <title>{title}</title>
        <path d={area} fill="var(--accent-dim)" />
        <path d={line} fill="none" stroke="var(--accent-strong)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <div className="mt-0.5 flex justify-between text-[10px] text-[color:var(--text-3)]">
        <span>{monthLabel(first.month)}</span>
        <span>Running total {gbp(last.cumulative)}</span>
      </div>
    </div>
  )
}

function Stat({ label, value, tone, note }: { label: string; value: string; tone?: 'pos' | 'neg'; note?: string }) {
  const color = tone === 'neg' ? 'text-[color:var(--red-strong)]' : tone === 'pos' ? 'text-[color:var(--green-strong)]' : 'text-[color:var(--text)]'
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-3)]">{label}</p>
      <p className={`truncate text-[15px] font-semibold tabular-nums leading-tight ${color}`}>{value}</p>
      {note ? <p className="truncate text-[10px] text-[color:var(--text-3)]">{note}</p> : null}
    </div>
  )
}

/**
 * Income, costs and profit to date for the account, from the same documents
 * Books counts: issued invoices net of VAT, tagged expenses and bills.
 */
export default function AccountMoneyPanel({ money }: { money: AccountMoney }) {
  if (money.income === 0 && money.costs === 0 && money.drafted === 0) return null
  const margin = money.margin == null ? undefined : `${Math.round(money.margin * 100)}% margin`
  const bits = [
    `${gbp(money.received)} received`,
    money.outstanding > 0 ? `${gbp(money.outstanding)} owed${money.overdue > 0 ? ` (${gbp(money.overdue)} late)` : ''}` : null,
    money.drafted > 0 ? `${gbp(money.drafted)} in drafts` : null,
  ].filter(Boolean)
  return (
    <div className="-mx-1 mb-1 rounded-control border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Income" value={gbp(money.income)} note="net, to date" />
        <Stat label="Costs" value={gbp(money.costs)} note={money.costs ? undefined : 'none tagged'} />
        <Stat label="Profit" value={gbp(money.profit)} tone={money.profit < 0 ? 'neg' : money.profit > 0 ? 'pos' : undefined} note={margin} />
      </div>
      <p className={`mt-1.5 text-[11px] ${money.overdue > 0 ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text-3)]'}`}>{bits.join(' · ')}</p>
      {money.series.length ? <RunningTotal series={money.series} /> : null}
      {money.unconvertedExpenses ? (
        <p className="mt-1 text-[10px] text-[color:var(--amber-strong)]">
          {money.unconvertedExpenses} foreign currency expense{money.unconvertedExpenses === 1 ? '' : 's'} left out of costs
        </p>
      ) : null}
    </div>
  )
}
