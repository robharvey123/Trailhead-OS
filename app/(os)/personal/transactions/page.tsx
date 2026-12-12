import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import { CategorySelect, DlaButtons } from '@/components/os/personal/PersonalControls'
import PersonalTabs from '@/components/os/personal/PersonalTabs'
import SetupNeeded from '@/components/os/personal/SetupNeeded'
import { requireOwnerPage } from '@/lib/build/guard'
import { CATEGORIES, NOT_SPENDING, round2 } from '@/lib/personal/core'
import { TX_SELECT, gbp, loadPersonal, toTransactions } from '@/lib/personal/data'

export const metadata = { title: 'Personal transactions' }
export const dynamic = 'force-dynamic'

const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'dla', label: "Director's loan check" },
  { value: 'reviewed', label: 'Loan decisions' },
] as const

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7)
}

export default async function PersonalTransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { supabase } = await requireOwnerPage()
  const sp = await searchParams
  const { ready, accounts } = await loadPersonal(supabase)
  const { count: dlaCount } = ready ? await supabase.from('personal_transactions').select('id', { count: 'exact', head: true }).eq('dla_status', 'possible') : { count: 0 }

  const header = (
    <PageHeader eyebrow="Personal" title="Transactions" description="Every bank line, categorised. Change a category and it sticks." tabs={<PersonalTabs active="/personal/transactions" dlaCount={dlaCount ?? 0} />} />
  )
  if (!ready) return <div className="mx-auto max-w-6xl space-y-5">{header}<SetupNeeded /></div>

  const view = VIEWS.find((v) => v.value === sp.view)?.value ?? 'all'
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : new Date().toISOString().slice(0, 7)
  const account = accounts.find((a) => a.id === sp.account)?.id ?? null
  const category = (CATEGORIES as readonly string[]).includes(sp.category ?? '') ? sp.category! : null
  const q = (sp.q ?? '').trim().slice(0, 60)

  let query = supabase.from('personal_transactions').select(TX_SELECT).order('booked_on', { ascending: false }).limit(1000)
  if (view === 'dla') query = query.eq('dla_status', 'possible')
  else if (view === 'reviewed') query = query.in('dla_status', ['confirmed', 'dismissed'])
  else {
    query = query.gte('booked_on', `${month}-01`).lt('booked_on', `${shiftMonth(month, 1)}-01`)
    if (account) query = query.eq('account_id', account)
    if (category) query = query.eq('category', category)
    if (q) query = query.or(`description.ilike.%${q.replace(/[%,()]/g, ' ')}%,counterparty.ilike.%${q.replace(/[%,()]/g, ' ')}%`)
  }
  const { data } = await query
  const txs = toTransactions(data)
  const accountName = new Map(accounts.map((a) => [a.id, a.name]))
  const moneyIn = round2(txs.filter((t) => t.amount > 0 && !t.is_transfer).reduce((s, t) => s + t.amount, 0))
  const spent = round2(txs.filter((t) => t.amount < 0 && !t.is_transfer && t.dla_status !== 'possible' && t.dla_status !== 'confirmed' && !NOT_SPENDING.includes(t.category ?? '')).reduce((s, t) => s - t.amount, 0))
  const bankAccounts = accounts.filter((a) => !a.manual && (a.kind === 'current' || a.kind === 'savings' || a.kind === 'credit_card'))

  const link = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams()
    const merged = { view, month, account, category, q: q || null, ...patch }
    for (const [k, v] of Object.entries(merged)) if (v && !(k === 'view' && v === 'all')) p.set(k, v)
    const s = p.toString()
    return `/personal/transactions${s ? `?${s}` : ''}`
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {header}

      <div className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link
            key={v.value}
            href={link({ view: v.value })}
            className={`rounded-pill border px-3 py-1.5 text-sm transition ${view === v.value ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'}`}
          >
            {v.label}
            {v.value === 'dla' && dlaCount ? ` (${dlaCount})` : ''}
          </Link>
        ))}
      </div>

      {view === 'all' ? (
        <form className="os-card flex flex-wrap items-end gap-3 p-4" action="/personal/transactions">
          <div className="flex items-center gap-2">
            <Link className="btn btn-secondary btn-sm" href={link({ month: shiftMonth(month, -1) })} aria-label="Previous month">Prev</Link>
            <span className="min-w-36 text-center text-sm font-semibold">{monthLabel(month)}</span>
            <Link className="btn btn-secondary btn-sm" href={link({ month: shiftMonth(month, 1) })} aria-label="Next month">Next</Link>
          </div>
          <input type="hidden" name="month" value={month} />
          <label className="text-sm">
            <span className="field-label block">Account</span>
            <select name="account" defaultValue={account ?? ''} className="os-input mt-1 w-48">
              <option value="">All accounts</option>
              {bankAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="field-label block">Category</span>
            <select name="category" defaultValue={category ?? ''} className="os-input mt-1 w-40">
              <option value="">All</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="field-label block">Search</span>
            <input name="q" defaultValue={q} className="os-input mt-1 w-48" placeholder="Payee or reference" />
          </label>
          <button type="submit" className="btn btn-secondary btn-sm">Filter</button>
          <p className="ml-auto text-sm text-[color:var(--text-2)]">
            In <span className="tabular-nums font-semibold">{gbp.format(moneyIn)}</span> · Spent <span className="tabular-nums font-semibold">{gbp.format(spent)}</span>
          </p>
        </form>
      ) : (
        <p className="text-sm text-[color:var(--text-2)]">
          {view === 'dla'
            ? "Payments between you and Trailhead, found by name or because the company's Revolut Business account shows the matching movement. Mark each one. This records your answer here only: nothing is posted to Books, so post confirmed loans in Books > Directors."
            : 'Lines you have already answered. Undo puts one back in the check list.'}
        </p>
      )}

      {txs.length === 0 ? (
        <div className="os-card p-8 text-center text-sm text-[color:var(--text-3)]">
          {view === 'dla' ? 'Nothing to check.' : view === 'reviewed' ? 'No decisions yet.' : 'No transactions for this month.'}
        </div>
      ) : (
        <div className="os-card overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Payee</th>
                <th className="hidden md:table-cell">Account</th>
                <th>{view === 'all' ? 'Category' : 'Check'}</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => (
                <tr key={t.id}>
                  <td className="whitespace-nowrap text-sm">{dayLabel(t.booked_on)}</td>
                  <td className="max-w-[18rem] text-sm">
                    <p className="truncate font-medium">{t.counterparty || t.description || 'Unknown'}</p>
                    {t.counterparty && t.description ? <p className="truncate text-xs text-[color:var(--text-3)]">{t.description}</p> : null}
                    {t.pending ? <span className="status-badge no-dot status-amber mt-1">Pending</span> : null}
                    {view !== 'all' && t.dla_reason ? <p className="mt-1 text-xs text-[color:var(--text-2)]">{t.dla_reason}</p> : null}
                  </td>
                  <td className="hidden text-sm text-[color:var(--text-2)] md:table-cell">{accountName.get(t.account_id) ?? ''}</td>
                  <td>
                    {view === 'all' ? (
                      <div className="flex flex-col gap-1">
                        <CategorySelect txId={t.id} category={t.category} />
                        {t.dla_status === 'possible' ? <Link href={link({ view: 'dla' })} className="text-xs">Loan check</Link> : null}
                      </div>
                    ) : (
                      <DlaButtons txId={t.id} status={t.dla_status ?? 'possible'} />
                    )}
                  </td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${t.amount > 0 ? 'text-[color:var(--green-strong)]' : ''}`}>
                    {t.amount > 0 ? '+' : ''}
                    {t.currency === 'GBP' ? gbp.format(t.amount) : `${t.amount.toFixed(2)} ${t.currency}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
