import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { CashFlowChart, NetWorthChart, SpendingChart } from '@/components/os/personal/PersonalCharts'
import { SyncButton } from '@/components/os/personal/PersonalControls'
import PersonalTabs from '@/components/os/personal/PersonalTabs'
import SetupNeeded from '@/components/os/personal/SetupNeeded'
import { requireOwnerPage } from '@/lib/build/guard'
import { cashFlowByMonth, consentState, netWorth, spendingByCategory, topPayees } from '@/lib/personal/core'
import { ago, gbp, gbp0, loadPersonal, toTransactions } from '@/lib/personal/data'

export const metadata = { title: 'Personal' }
export const dynamic = 'force-dynamic'

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'red' | 'green' }) {
  return (
    <div className="os-card px-4 py-3">
      <p className="os-label">{label}</p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${tone === 'red' ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text)]'}`}>{value}</p>
      {note ? <p className="text-xs text-[color:var(--text-3)]">{note}</p> : null}
    </div>
  )
}

export default async function PersonalOverviewPage() {
  const { supabase } = await requireOwnerPage()
  const { ready, connections, accounts } = await loadPersonal(supabase)

  const header = (dla = 0) => (
    <PageHeader
      eyebrow="Personal"
      title="Personal finances"
      description="Only you can see this. None of it reaches Books, reports, the connector or the team."
      actions={ready && connections.length ? <SyncButton /> : undefined}
      tabs={<PersonalTabs active="/personal" dlaCount={dla} />}
    />
  )

  if (!ready) {
    return <div className="mx-auto max-w-6xl space-y-5">{header()}<SetupNeeded /></div>
  }

  const now = new Date()
  const yearAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)).toISOString().slice(0, 10)
  const [txRes, snapRes, dlaRes] = await Promise.all([
    supabase.from('personal_transactions').select('id, account_id, booked_on, amount, currency, description, counterparty, pending, category, is_transfer, dla_status, dla_reason').gte('booked_on', yearAgo).limit(20000),
    supabase.from('personal_snapshots').select('day, assets_gbp, liabilities_gbp, net_worth_gbp').order('day', { ascending: true }).limit(730),
    supabase.from('personal_transactions').select('id', { count: 'exact', head: true }).eq('dla_status', 'possible'),
  ])
  const txs = toTransactions(txRes.data)
  const nw = netWorth(accounts)
  const flow = cashFlowByMonth(txs, 12, now)
  const spending = spendingByCategory(txs, now)
  const monthKey = now.toISOString().slice(0, 7)
  const payees = topPayees(txs.filter((t) => t.booked_on.startsWith(monthKey)))
  const monthName = now.toLocaleDateString('en-GB', { month: 'long', timeZone: 'Europe/London' })
  const snapshots = (snapRes.data ?? []).map((s) => ({ day: s.day as string, netWorth: Number(s.net_worth_gbp), assets: Number(s.assets_gbp), liabilities: Number(s.liabilities_gbp) }))
  const dlaCount = dlaRes.count ?? 0
  const thisMonth = flow[flow.length - 1]

  const attention = connections.flatMap((c) => {
    if (c.kind === 'bank') {
      const cs = consentState(c.consent_expires_at, now)
      if (c.status === 'expired' || cs.state === 'expired') return [{ id: c.id, text: `${c.label}: bank consent has ended. Renew it on Accounts to keep transactions flowing.` }]
      if (cs.state === 'renew_soon') return [{ id: c.id, text: `${c.label}: bank consent ends in ${cs.daysLeft} day${cs.daysLeft === 1 ? '' : 's'}. Renew it on Accounts.` }]
    }
    if (c.status === 'error') return [{ id: c.id, text: `${c.label}: last sync failed. ${c.last_error ?? ''}` }]
    return []
  })

  if (!connections.length && !accounts.length) {
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        {header()}
        <EmptyState
          title="Nothing connected yet"
          description="Link your bank accounts read-only, add exchange keys or wallet addresses, and add things like your house or pension by hand."
          action={<Link href="/personal/accounts" className="btn btn-primary">Add accounts</Link>}
        />
      </div>
    )
  }

  const lastSync = connections.map((c) => c.last_synced_at).filter(Boolean).sort().pop() ?? null

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {header(dlaCount)}

      {attention.length || dlaCount ? (
        <div role="status" className="space-y-2 rounded-card border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          {dlaCount ? (
            <p>
              <Link href="/personal/transactions?view=dla" className="font-semibold underline">
                {dlaCount} payment{dlaCount === 1 ? '' : 's'} to check
              </Link>{' '}
              between you and Trailhead. Tell the OS which ones are director&apos;s loan movements.
            </p>
          ) : null}
          {attention.map((a) => <p key={a.id}>{a.text}</p>)}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Net worth" value={gbp0.format(nw.netWorth)} note={`Synced ${ago(lastSync)}`} tone={nw.netWorth < 0 ? 'red' : undefined} />
        <Tile label="Cash" value={gbp0.format(nw.cash)} note="Current and savings" />
        <Tile label="Crypto" value={gbp0.format(nw.crypto)} note={nw.unpriced ? `${nw.unpriced} unpriced` : 'At today’s price'} />
        <Tile label="Other assets" value={gbp0.format(nw.other)} note="Property, pensions, investments" />
        <Tile label="Debts" value={gbp0.format(nw.liabilities)} note="Cards, loans, mortgage" tone={nw.liabilities > 0 ? 'red' : undefined} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <NetWorthChart rows={snapshots} />
        <CashFlowChart rows={flow} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        {spending.length ? (
          <SpendingChart rows={spending} monthName={monthName} />
        ) : (
          <div className="os-card p-5 text-sm text-[color:var(--text-2)]">No spending yet this month.</div>
        )}
        <div className="os-card p-5">
          <h2 className="text-base font-semibold text-[color:var(--text)]">This month</h2>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
            <div><dt className="os-label">In</dt><dd className="tabular-nums">{gbp0.format(thisMonth.moneyIn)}</dd></div>
            <div><dt className="os-label">Out</dt><dd className="tabular-nums">{gbp0.format(thisMonth.moneyOut)}</dd></div>
            <div><dt className="os-label">Net</dt><dd className={`tabular-nums ${thisMonth.net < 0 ? 'text-[color:var(--red-strong)]' : ''}`}>{gbp0.format(thisMonth.net)}</dd></div>
          </dl>
          <h3 className="mt-5 text-sm font-semibold text-[color:var(--text)]">Where it went</h3>
          {payees.length ? (
            <ul className="mt-2 divide-y divide-[var(--border)] text-sm">
              {payees.map((p) => (
                <li key={p.payee} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 truncate">{p.payee}<span className="ml-2 text-xs text-[color:var(--text-3)]">{p.count}x</span></span>
                  <span className="tabular-nums">{gbp.format(p.total)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-[color:var(--text-3)]">No payments yet this month.</p>
          )}
          <Link href={`/personal/transactions?month=${monthKey}`} className="mt-3 inline-block text-sm">All transactions</Link>
        </div>
      </div>
    </div>
  )
}
