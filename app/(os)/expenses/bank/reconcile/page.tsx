import Link from 'next/link'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { formatCurrencyWithCode } from '@/lib/format'
import { monthRange, reconcile, type ReconcileRow } from '@/lib/revolut/reconcile'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Reconciliation' }
export const dynamic = 'force-dynamic'

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

function Line({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className={muted ? 'text-[color:var(--text-3)]' : 'text-[color:var(--text-2)]'}>{label}</span>
      <span className="font-medium text-[color:var(--text)]">{value}</span>
    </div>
  )
}

export default async function ReconcilePage({ searchParams }: { searchParams?: Promise<{ month?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/expenses')

  const resolved = searchParams ? await searchParams : undefined
  const range = monthRange(resolved?.month)

  const { data, error } = await supabase
    .from('bank_transactions')
    .select('direction, amount, fee, currency, state, internal, review_status')
    .gte('occurred_at', range.start.toISOString())
    .lt('occurred_at', range.end.toISOString())
    .limit(5000)
  const summary = reconcile((data ?? []) as ReconcileRow[])
  const unexplained = summary.reduce((n, c) => n + c.unexplainedCount, 0)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Reconciliation"
        description="Every bank line for the month, and how much of it is explained. A line is explained once it is matched to an invoice, added as an expense or dismissed."
        actions={
          <Link href="/expenses/bank" className="btn btn-ghost">
            Bank feed
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/expenses/bank/reconcile?month=${range.prev}`} className="btn btn-ghost">
          Previous
        </Link>
        <p className="text-base font-semibold text-[color:var(--text)]">{monthFmt.format(range.start)}</p>
        {range.next ? (
          <Link href={`/expenses/bank/reconcile?month=${range.next}`} className="btn btn-ghost">
            Next
          </Link>
        ) : null}
      </div>

      {error ? (
        <div className="os-card p-6 text-sm text-[var(--red-strong)]">Could not load bank transactions: {error.message}</div>
      ) : summary.length === 0 ? (
        <div className="os-card p-6">
          <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)]">
            No bank transactions in this month.
          </div>
        </div>
      ) : (
        <>
          <div className="os-card flex flex-wrap items-center justify-between gap-3 p-6">
            <p className="text-sm text-[color:var(--text-2)]">
              {unexplained === 0
                ? 'Every line this month is explained.'
                : `${unexplained} line${unexplained === 1 ? '' : 's'} still to review this month.`}
            </p>
            {unexplained > 0 ? (
              <Link href="/expenses/bank" className="btn btn-primary">
                Review now
              </Link>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {summary.map((c) => {
              const money = (n: number) => formatCurrencyWithCode(n, c.currency)
              return (
                <div key={c.currency} className="os-card p-6">
                  <div className="mb-4 flex items-baseline justify-between gap-3">
                    <h2 className="text-base font-semibold text-[color:var(--text)]">{c.currency}</h2>
                    <p className={`text-sm font-medium ${c.unexplainedCount === 0 ? 'text-[var(--emerald-strong)]' : 'text-[var(--amber-strong)]'}`}>
                      {c.explainedPercent}% explained
                    </p>
                  </div>
                  <Line label="Money in" value={money(c.moneyIn)} />
                  <Line label="Matched to invoices" value={money(c.matchedIn)} muted />
                  <Line label="Money out" value={money(c.moneyOut)} />
                  <Line label="Added as expenses" value={money(c.expensedOut)} muted />
                  <Line label="Dismissed" value={money(c.dismissed)} muted />
                  {c.fees > 0 ? <Line label="Bank fees" value={money(c.fees)} muted /> : null}
                  <div className="mt-2 border-t border-[color:var(--border)] pt-2">
                    <Line label={`To review (${c.unexplainedCount})`} value={money(c.unexplained)} />
                  </div>
                  <p className="mt-3 text-xs text-[color:var(--text-3)]">
                    {c.lines} line{c.lines === 1 ? '' : 's'}
                    {c.pendingCount > 0 ? `, ${c.pendingCount} pending` : ''}
                    {c.internalCount > 0 ? `, plus ${c.internalCount} internal transfer${c.internalCount === 1 ? '' : 's'} or exchange${c.internalCount === 1 ? '' : 's'} left out` : ''}
                  </p>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
