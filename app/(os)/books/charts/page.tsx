import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AgedChart, CashChart, ForecastChart, LoansChart, MonthlyProfitChart, SpendChart } from '@/components/os/BooksCharts'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { booksInsights } from '@/lib/books/insights'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Books charts' }
export const dynamic = 'force-dynamic'

export default async function BooksChartsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Charts"
      description="The last twelve months from the ledger, what is owed each way, and where cash is heading."
      tabs={<BooksTabs active="/books/charts" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const ctx = await loadLedger(db)
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }
  const today = londonToday()
  const data = await booksInsights(db, ctx, today)
  const ytd = data.monthly.filter((m) => m.month >= data.financialYear.start.slice(0, 7))
  const income = ytd.reduce((s, m) => s + m.income, 0)
  const profit = ytd.reduce((s, m) => s + m.profit, 0)

  return (
    <div className="space-y-6">
      {header}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        {[
          ['Income this year', income],
          ['Profit this year, before tax', profit],
          ['Cash now', data.openingCash],
          ['Lowest cash in 13 weeks', data.forecast.lowest.balance],
        ].map(([label, value]) => (
          <div key={label as string} className="os-card p-4">
            <p className="os-label">{label}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${(value as number) < 0 ? 'text-[var(--red-strong)]' : 'text-[color:var(--text)]'}`}>{formatMoney(value as number)}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <MonthlyProfitChart rows={data.monthly} />
        <CashChart rows={data.cash} />
        <SpendChart rows={data.spend} />
        <ForecastChart weeks={data.forecast.weeks} />
        <AgedChart rows={data.aged} />
        <LoansChart loans={data.loans} />
      </div>
    </div>
  )
}
