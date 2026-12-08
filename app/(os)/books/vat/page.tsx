import Link from 'next/link'
import { redirect } from 'next/navigation'
import BooksTabs from '@/components/os/BooksTabs'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { VAT_CODE_LABELS, quarterRange, vatReturn } from '@/lib/books/books'
import { loadBooks, londonToday } from '@/lib/books/data'
import { getCompanySettings } from '@/lib/company-settings'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'VAT return' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const day = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00Z`))
const pounds = (n: number) => `£${n.toLocaleString('en-GB')}`

function Box({ n, label, value, strong }: { n: number; label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-[color:var(--border)] py-2.5 text-sm first:border-t-0">
      <span className="flex gap-3">
        <span className="w-12 shrink-0 text-[color:var(--text-3)]">Box {n}</span>
        <span className={strong ? 'font-semibold text-[color:var(--text)]' : 'text-[color:var(--text-2)]'}>{label}</span>
      </span>
      <span className={`tabular-nums ${strong ? 'font-semibold' : 'font-medium'} text-[color:var(--text)]`}>{value}</span>
    </div>
  )
}

export default async function VatReturnPage({ searchParams }: { searchParams?: Promise<{ q?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const resolved = searchParams ? await searchParams : undefined
  const quarter = quarterRange(resolved?.q, londonToday())
  const [books, settings] = await Promise.all([loadBooks(supabase), getCompanySettings(supabase)])
  const ret = vatReturn(books.sales, books.purchases, quarter.from, quarter.to)
  const sales = books.sales.filter((s) => s.date >= quarter.from && s.date <= quarter.to)
  const purchases = books.purchases.filter((p) => p.date >= quarter.from && p.date <= quarter.to)
  const ukSales = sales.filter((s) => s.code === 'zero' && s.codeInferred).reduce((sum, s) => sum + s.netGbp, 0)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="VAT return"
        description="The nine boxes for a quarter, worked out from your invoices and expenses on the invoice date."
        actions={
          <>
            <a href={`/api/books/export?from=${quarter.from}&to=${quarter.to}`} className="btn btn-primary">
              Export this quarter
            </a>
          </>
        }
        tabs={<BooksTabs active="/books/vat" />}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/books/vat?q=${quarter.prev}`} className="btn btn-ghost">
          Previous
        </Link>
        <p className="text-base font-semibold text-[color:var(--text)]">
          {quarter.label}
          <span className="ml-2 text-sm font-normal text-[color:var(--text-3)]">
            {day(quarter.from)} to {day(quarter.to)}
          </span>
        </p>
        {quarter.next ? (
          <Link href={`/books/vat?q=${quarter.next}`} className="btn btn-ghost">
            Next
          </Link>
        ) : null}
      </div>

      {!settings.vat_registered ? (
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
          <p className="font-medium text-[color:var(--text)]">Trailhead is not VAT registered, so there is nothing to file or pay.</p>
          <p className="mt-1">
            This is what the return would look like from the figures as they stand.
            {ukSales > 0
              ? ` If you had been registered, UK sales of ${formatMoney(ukSales)} this quarter would have carried about ${formatMoney(ukSales * 0.2)} of VAT at 20%.`
              : ''}{' '}
            When you register, turn on VAT registered in Settings and this page becomes the working return.
          </p>
        </div>
      ) : null}

      {!books.vatColumnsReady ? (
        <div className="os-card p-6 text-sm text-[var(--amber-strong)]">
          VAT codes are not set up in the database yet. Run the books VAT codes migration to record VAT on expenses and set the
          treatment on invoices. Until then, expenses count with no VAT to reclaim.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card p-6">
          <h2 className="mb-2 text-base font-semibold text-[color:var(--text)]">Return boxes</h2>
          <Box n={1} label="VAT due on sales" value={formatMoney(ret.box1)} />
          <Box n={2} label="VAT due on EU acquisitions" value={formatMoney(ret.box2)} />
          <Box n={3} label="Total VAT due" value={formatMoney(ret.box3)} strong />
          <Box n={4} label="VAT reclaimed on purchases" value={formatMoney(ret.box4)} />
          <Box
            n={5}
            label={ret.box5 >= 0 ? 'Net VAT to pay HMRC' : 'Net VAT to reclaim from HMRC'}
            value={formatMoney(Math.abs(ret.box5))}
            strong
          />
          <Box n={6} label="Total sales, excluding VAT" value={pounds(ret.box6)} />
          <Box n={7} label="Total purchases, excluding VAT" value={pounds(ret.box7)} />
          <Box n={8} label="Goods supplied to the EU" value={pounds(ret.box8)} />
          <Box n={9} label="Goods acquired from the EU" value={pounds(ret.box9)} />
          <p className="mt-3 text-xs text-[color:var(--text-3)]">
            Boxes 2, 8 and 9 only apply to goods moving through Northern Ireland, so they stay at nil. Calendar quarters are used
            until HMRC gives you your own VAT periods.
          </p>
        </div>

        <div className="os-card p-6">
          <h2 className="mb-2 text-base font-semibold text-[color:var(--text)]">By VAT treatment</h2>
          {ret.byCode.length === 0 ? (
            <p className="text-sm text-[color:var(--text-3)]">Nothing coded in this quarter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[color:var(--text-3)]">
                    <th className="py-2 pr-4 font-medium">Treatment</th>
                    <th className="py-2 pr-4 text-right font-medium">Sales</th>
                    <th className="py-2 pr-4 text-right font-medium">VAT</th>
                    <th className="py-2 pr-4 text-right font-medium">Purchases</th>
                    <th className="py-2 text-right font-medium">VAT</th>
                  </tr>
                </thead>
                <tbody>
                  {ret.byCode.map((c) => (
                    <tr key={c.code} className="border-t border-[color:var(--border)]">
                      <td className="py-2 pr-4 text-[color:var(--text-2)]">{VAT_CODE_LABELS[c.code]}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(c.salesNet)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(c.salesVat)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(c.purchasesNet)}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(c.purchasesVat)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ret.uncodedPurchases > 0 ? (
            <p className="mt-3 text-sm text-[var(--amber-strong)]">
              {ret.uncodedPurchases} expense{ret.uncodedPurchases === 1 ? ' has' : 's have'} no VAT code this quarter, so no VAT
              is reclaimed on {ret.uncodedPurchases === 1 ? 'it' : 'them'}. Open each one from the list below to set it.
            </p>
          ) : null}
        </div>
      </div>

      <div className="os-card p-6">
        <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Sales in this quarter</h2>
        {sales.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">No invoices dated in this quarter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[color:var(--text-3)]">
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Invoice</th>
                  <th className="py-2 pr-4 font-medium">Customer</th>
                  <th className="py-2 pr-4 font-medium">Treatment</th>
                  <th className="py-2 pr-4 text-right font-medium">Net</th>
                  <th className="py-2 text-right font-medium">VAT</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => (
                  <tr key={s.id} className="border-t border-[color:var(--border)]">
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">{day(s.date)}</td>
                    <td className="py-2 pr-4">
                      <Link href={`/invoicing/${s.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                        {s.number}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">
                      {s.customer}
                      {s.country ? `, ${s.country}` : ''}
                    </td>
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">
                      {VAT_CODE_LABELS[s.code]}
                      {s.codeInferred ? <span className="text-[color:var(--text-3)]"> (automatic)</span> : null}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(s.netGbp)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(s.vatGbp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="os-card p-6">
        <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Purchases in this quarter</h2>
        {purchases.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">No expenses dated in this quarter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[color:var(--text-3)]">
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Expense</th>
                  <th className="py-2 pr-4 font-medium">Category</th>
                  <th className="py-2 pr-4 font-medium">Treatment</th>
                  <th className="py-2 pr-4 text-right font-medium">Gross</th>
                  <th className="py-2 text-right font-medium">VAT</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => (
                  <tr key={p.id} className="border-t border-[color:var(--border)]">
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">{day(p.date)}</td>
                    <td className="py-2 pr-4">
                      <Link href={`/expenses/${p.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                        {p.description}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">{p.category}</td>
                    <td className="py-2 pr-4 text-[color:var(--text-2)]">
                      {p.code ? VAT_CODE_LABELS[p.code] : <span className="text-[var(--amber-strong)]">Not set</span>}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(p.grossGbp)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(p.vatGbp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
