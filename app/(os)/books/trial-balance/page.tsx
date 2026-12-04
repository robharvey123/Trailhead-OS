import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { financialYear, trialBalance } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'
import { roundMoney } from '@/lib/types'

export const metadata = { title: 'Trial balance' }
export const dynamic = 'force-dynamic'

export default async function TrialBalancePage({ searchParams }: { searchParams?: Promise<{ date?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const resolved = searchParams ? await searchParams : undefined
  const asAt = /^\d{4}-\d{2}-\d{2}$/.test(resolved?.date ?? '') ? (resolved?.date as string) : londonToday()
  const ctx = await loadLedger(supabase as unknown as SupabaseClient)

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Trial balance"
      description="Every account's balance at a date. Income and cost accounts run from the start of the financial year."
      actions={
        ctx.ready ? (
          <a href={`/api/books/ledger-export?date=${asAt}`} className="btn btn-primary">
            Export ledger
          </a>
        ) : null
      }
      tabs={<BooksTabs active="/books/trial-balance" />}
    />
  )
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }

  const fy = financialYear(asAt, ctx.yearEnd)
  const rows = trialBalance(ctx.ledger, ctx.accounts, asAt, ctx.yearEnd)
  const debits = roundMoney(rows.reduce((s, r) => s + Math.max(r.balance, 0), 0))
  const credits = roundMoney(rows.reduce((s, r) => s + Math.max(-r.balance, 0), 0))

  return (
    <div className="space-y-6">
      {header}
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="text-sm">
          <span className="field-label block">As at</span>
          <input type="date" name="date" defaultValue={asAt} className="os-input" />
        </label>
        <button type="submit" className="btn btn-ghost">
          Show
        </button>
        <Link href={`/books/trial-balance?date=${fy.end}`} className="btn btn-ghost">
          Year end
        </Link>
      </form>

      <div className="os-card overflow-x-auto p-0">
        <table className="data-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Account</th>
              <th className="text-right">Debit</th>
              <th className="text-right">Credit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.account.code}>
                <td className="tabular-nums">{r.account.code}</td>
                <td>
                  <Link href={`/books/accounts/${r.account.code}?to=${asAt}`} className="hover:text-[color:var(--accent-strong)]">
                    {r.account.name}
                  </Link>
                </td>
                <td className="text-right tabular-nums">{r.balance > 0 ? formatMoney(r.balance) : ''}</td>
                <td className="text-right tabular-nums">{r.balance < 0 ? formatMoney(-r.balance) : ''}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td />
              <td>Total</td>
              <td className="text-right tabular-nums">{formatMoney(debits)}</td>
              <td className="text-right tabular-nums">{formatMoney(credits)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {debits !== credits ? (
        <p className="text-sm text-[var(--red-strong)]">Debits and credits differ by {formatMoney(roundMoney(debits - credits))}.</p>
      ) : null}
    </div>
  )
}
