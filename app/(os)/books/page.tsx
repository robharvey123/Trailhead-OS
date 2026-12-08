import Link from 'next/link'
import { redirect } from 'next/navigation'
import BooksSalesTable from '@/components/os/BooksSalesTable'
import BooksTabs from '@/components/os/BooksTabs'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { PERIOD_KEYS, periodRange, thresholdTracker } from '@/lib/books/books'
import { ledgerProfitAndLoss } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { monthlyProfit } from '@/lib/books/series'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBooks, londonToday } from '@/lib/books/data'
import { listSavedReports, savedHref } from '@/lib/books/reports/saved'
import { getCompanySettings } from '@/lib/company-settings'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Books' }
export const dynamic = 'force-dynamic'

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const monthLabel = (key: string) => monthFmt.format(new Date(`${key}-01T00:00:00Z`))

const PERIOD_LABELS: Record<string, string> = {
  '12m': 'Last 12 months',
  month: 'This month',
  quarter: 'This quarter',
  year: 'This year',
  all: 'All time',
}

const LEVEL_TEXT = {
  clear: 'Well under the threshold.',
  watch: 'Getting closer. Check this each month.',
  close: 'Close to the threshold. Plan for registration now.',
  over: 'Over the threshold. You must register within 30 days of the end of the month you went over.',
} as const

const LEVEL_COLOUR = {
  clear: 'text-[var(--emerald-strong)]',
  watch: 'text-[var(--amber-strong)]',
  close: 'text-[var(--amber-strong)]',
  over: 'text-[var(--red-strong)]',
} as const

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className={strong ? 'font-semibold text-[color:var(--text)]' : 'text-[color:var(--text-2)]'}>{label}</span>
      <span className={`tabular-nums ${strong ? 'font-semibold' : 'font-medium'} text-[color:var(--text)]`}>{value}</span>
    </div>
  )
}

export default async function BooksPage({ searchParams }: { searchParams?: Promise<{ period?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const resolved = searchParams ? await searchParams : undefined
  const today = londonToday()
  const period = periodRange(resolved?.period, today)
  const [books, settings, workstreamRes, saved, ledgerCtx] = await Promise.all([
    loadBooks(supabase),
    getCompanySettings(supabase),
    supabase.from('workstreams').select('id, label').order('sort_order'),
    listSavedReports(supabase as unknown as Parameters<typeof listSavedReports>[0]),
    loadLedger(supabase as unknown as SupabaseClient),
  ])
  const pinned = saved.reports.filter((r) => r.pinned)
  const periodSales = books.sales.filter((s) => s.date >= period.from && s.date <= period.to).reverse()
  const uncategorised = periodSales.filter((s) => !s.workstreamId).length
  // One P&L: the ledger, by nominal account, the same figures as Reports.
  const pnl = ledgerProfitAndLoss(ledgerCtx.ledger, ledgerCtx.accounts, period.from, period.to)
  const firstPosting = ledgerCtx.ledger.postings.reduce<string | null>((min, p) => (min == null || p.date < min ? p.date : min), null)
  const monthsFrom = period.from > (firstPosting ?? period.from) ? period.from : firstPosting ?? period.from
  const months = monthlyProfit(ledgerCtx.ledger, ledgerCtx.accounts, monthsFrom, period.to)
    .filter((m) => m.income !== 0 || m.costs !== 0)
    .reverse()
  const incomeSections = pnl.sections.filter((x) => x.subtype === 'sales' || x.subtype === 'other_income')
  const costSections = pnl.sections.filter((x) => x.subtype !== 'sales' && x.subtype !== 'other_income')
  const tracker = thresholdTracker(books.sales, today)
  const exportHref = `/api/books/export?from=${period.from}&to=${period.to}`

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Books"
        description="Profit and loss from the ledger, by nominal account, in pounds. The same figures as Reports."
        actions={
          <>
            <Link href="/expenses/bank/reconcile" className="btn btn-ghost">
              Reconciliation
            </Link>
            <a href={exportHref} className="btn btn-primary">
              Export for accountant
            </a>
          </>
        }
        tabs={<BooksTabs active="/books" />}
      />

      {pinned.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="os-label">Pinned reports</span>
          {pinned.map((r) => (
            <Link key={r.id} href={savedHref(r)} className="btn btn-ghost">
              {r.name}
            </Link>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {PERIOD_KEYS.map((key) => (
          <Link
            key={key}
            href={`/books?period=${key}`}
            className={`btn ${period.key === key ? 'btn-primary' : 'btn-ghost'}`}
          >
            {PERIOD_LABELS[key]}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card p-6">
          <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Profit and loss, {period.label.toLowerCase()}</h2>
          {!ledgerCtx.ready ? (
            <p className="py-1.5 text-sm text-[color:var(--text-3)]">Run the ledger migration to see the profit and loss.</p>
          ) : null}
          <p className="field-label mb-1">Income</p>
          {incomeSections.length === 0 ? (
            <p className="py-1.5 text-sm text-[color:var(--text-3)]">No income in this period.</p>
          ) : (
            incomeSections.flatMap((sec) =>
              sec.lines.map((line) => (
                <Row key={line.code} label={`${line.code} ${line.name}`} value={formatMoney(line.amount)} />
              ))
            )
          )}
          <div className="border-t border-[color:var(--border)]">
            <Row label="Total income" value={formatMoney(pnl.income)} strong />
          </div>
          {costSections.length === 0 ? (
            <>
              <p className="field-label mb-1 mt-4">Costs</p>
              <p className="py-1.5 text-sm text-[color:var(--text-3)]">No costs in this period.</p>
            </>
          ) : (
            costSections.map((sec) => (
              <div key={sec.subtype}>
                <p className="field-label mb-1 mt-4">{sec.label}</p>
                {sec.lines.map((line) => (
                  <Link key={line.code} href={`/expenses?code=${line.code}`} className="block hover:opacity-80">
                    <Row label={`${line.code} ${line.name}`} value={formatMoney(line.amount)} />
                  </Link>
                ))}
              </div>
            ))
          )}
          <div className="border-t border-[color:var(--border)]">
            <Row label="Total costs" value={formatMoney(pnl.costs)} strong />
          </div>
          <div className="mt-4 border-t-2 border-[color:var(--border)] pt-1">
            <Row label="Profit" value={formatMoney(pnl.profit)} strong />
          </div>
          {pnl.income > 0 ? (
            <p className="mt-2 text-xs text-[color:var(--text-3)]">
              Margin {Math.round((pnl.profit / pnl.income) * 100)}%.{' '}
              {settings.vat_registered ? 'Costs exclude VAT you can reclaim.' : 'Costs include VAT, as you are not VAT registered.'}{' '}
              <Link href="/books/reports" className="underline">
                Full reports
              </Link>
            </p>
          ) : null}
        </div>

        <div className="os-card p-6">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-base font-semibold text-[color:var(--text)]">VAT registration threshold</h2>
            <p className={`text-sm font-medium ${LEVEL_COLOUR[tracker.level]}`}>{tracker.percent}%</p>
          </div>
          <p className="text-2xl font-semibold tabular-nums text-[color:var(--text)]">
            {formatMoney(tracker.rolling)}
            <span className="ml-2 text-sm font-normal text-[color:var(--text-3)]">of {formatMoney(tracker.threshold)}</span>
          </p>
          <progress
            className="mt-3 h-2 w-full overflow-hidden rounded-full"
            value={Math.min(tracker.rolling, tracker.threshold)}
            max={tracker.threshold}
          />
          <p className="mt-3 text-sm text-[color:var(--text-2)]">{LEVEL_TEXT[tracker.level]}</p>
          <div className="mt-3">
            <Row label="Taxable sales, last 12 months" value={formatMoney(tracker.rolling)} />
            <Row label="Room before you must register" value={formatMoney(tracker.headroom)} />
            <Row label="Sales left out (customers abroad or exempt)" value={formatMoney(tracker.excluded)} />
          </div>
          <p className="mt-3 text-xs text-[color:var(--text-3)]">
            The test is taxable sales over any rolling 12 months, so it is checked at each month end. Services billed to customers
            outside the UK are treated as outside the scope of UK VAT and left out. Change that on an invoice with its VAT treatment
            field, and confirm the treatment with your accountant.
          </p>
        </div>
      </div>

      <div className="os-card p-6">
        <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Month by month</h2>
        {months.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">Nothing in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[color:var(--text-3)]">
                  <th className="py-2 pr-4 font-medium">Month</th>
                  <th className="py-2 pr-4 text-right font-medium">Income</th>
                  <th className="py-2 pr-4 text-right font-medium">Costs</th>
                  <th className="py-2 text-right font-medium">Profit</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className="border-t border-[color:var(--border)]">
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">{monthLabel(m.month)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-[color:var(--text)]">{formatMoney(m.income)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-[color:var(--text)]">{formatMoney(m.costs)}</td>
                    <td className="py-2 text-right font-medium tabular-nums text-[color:var(--text)]">{formatMoney(m.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="os-card p-6">
        <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Taxable sales by month</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[color:var(--text-3)]">
                <th className="py-2 pr-4 font-medium">Month</th>
                <th className="py-2 pr-4 text-right font-medium">Taxable sales</th>
                <th className="py-2 pr-4 text-right font-medium">12 months to month end</th>
                <th className="py-2 text-right font-medium">Of threshold</th>
              </tr>
            </thead>
            <tbody>
              {tracker.months.map((m) => (
                <tr key={m.month} className="border-t border-[color:var(--border)]">
                  <td className="py-2 pr-4 text-[color:var(--text-2)]">{monthLabel(m.month)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-[color:var(--text)]">{formatMoney(m.taxable)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-[color:var(--text)]">{formatMoney(m.rolling)}</td>
                  <td className="py-2 text-right tabular-nums text-[color:var(--text-2)]">
                    {Math.round((m.rolling / tracker.threshold) * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="os-card p-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Invoices in this period</h2>
          {uncategorised > 0 ? (
            <p className="text-sm text-[var(--amber-strong)]">
              {uncategorised} without a category. Pick one on the row.
            </p>
          ) : null}
        </div>
        <BooksSalesTable
          rows={periodSales.map((s) => ({
            id: s.id,
            number: s.number,
            date: s.date,
            customer: s.customer,
            netGbp: s.netGbp,
            workstreamId: s.workstreamId,
            vatCode: s.codeInferred ? null : s.code,
            inferredCode: s.code,
          }))}
          workstreams={(workstreamRes.data ?? []) as Array<{ id: string; label: string }>}
          vatReady={books.vatColumnsReady}
        />
      </div>

      {books.unconverted.length > 0 ? (
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
          {books.unconverted.length} expense{books.unconverted.length === 1 ? ' is' : 's are'} in another currency and left out of
          these figures. Re-enter {books.unconverted.length === 1 ? 'it' : 'them'} in pounds at the amount that left the bank to
          include {books.unconverted.length === 1 ? 'it' : 'them'}.
        </div>
      ) : null}
    </div>
  )
}
