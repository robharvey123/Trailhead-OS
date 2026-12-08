import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import { AdjustmentForm, AssetActions, AssetForm, BookTaxButton, DeleteAdjustmentButton, LockDateControl } from '@/components/os/YearEndClient'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { ledgerChecks } from '@/lib/books/checks'
import { londonToday } from '@/lib/books/data'
import { financialYear } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { ADJUSTMENT_LABELS, assetValue, registerAgreement, taxComputation, taxDueDate } from '@/lib/books/year-end'
import { listFixedAssets } from '@/lib/books/year-end-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Year end' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export default async function YearEndPage({ searchParams }: { searchParams?: Promise<{ date?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')
  const requested = searchParams ? (await searchParams).date : undefined

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Year end"
      description="Fixed assets, accruals and prepayments, corporation tax, then lock the year and send the pack to the accountant."
      tabs={<BooksTabs active="/books/year-end" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const [ctx, register] = await Promise.all([loadLedger(db), listFixedAssets(db)])
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }
  if (!register.ready) {
    return (
      <div className="space-y-6">
        {header}
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
          Run <code>supabase/migrations/20261205130000_books_year_end.sql</code> in the Supabase SQL editor, then reload this page.
          <p className="mt-2 text-xs text-[color:var(--text-3)]">{register.error}</p>
        </div>
      </div>
    )
  }

  const today = londonToday()
  const fy = financialYear(requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : today, ctx.yearEnd)
  const previous = financialYear(dayBefore(fy.start), ctx.yearEnd)
  const current = financialYear(today, ctx.yearEnd)
  const asAt = fy.end < today ? fy.end : today
  const ended = fy.end < today

  const checks = ledgerChecks(ctx.ledger, ctx.accounts, asAt, ctx.yearEnd)
  const agreement = registerAgreement(ctx.ledger, ctx.accounts, ctx.fixedAssets, asAt, ctx.yearEnd)
  const tax = taxComputation({ ledger: ctx.ledger, accounts: ctx.accounts, assets: ctx.fixedAssets, yearEnd: ctx.yearEnd, date: fy.end })
  const locked = ctx.lockDate != null && ctx.lockDate >= fy.end
  const allChecks = [
    ...checks,
    {
      key: 'register',
      ok: agreement.every((r) => r.difference === 0),
      title: agreement.every((r) => r.difference === 0) ? 'The asset register agrees with the ledger' : 'The asset register and the ledger differ',
      detail: agreement.every((r) => r.difference === 0)
        ? 'Cost on the register matches each asset account.'
        : agreement
            .filter((r) => r.difference !== 0)
            .map((r) => `${r.label}: ledger ${formatMoney(r.ledger)}, register ${formatMoney(r.register)}`)
            .join('. '),
      href: undefined,
    },
    {
      key: 'tax',
      ok: Math.abs(tax.toBook) < 1,
      title: Math.abs(tax.toBook) < 1 ? 'Corporation tax is booked' : 'Corporation tax not booked yet',
      detail: Math.abs(tax.toBook) < 1 ? `${formatMoney(tax.booked)} charged for the year.` : `Estimate ${formatMoney(tax.tax)}, booked ${formatMoney(tax.booked)}. Book it once the year’s figures are final.`,
      href: undefined,
    },
    {
      key: 'lock',
      ok: locked,
      title: locked ? `Locked up to ${shortDate(ctx.lockDate as string)}` : 'The year is not locked',
      detail: locked ? 'Journals, bills, assets and adjustments in the year cannot change.' : 'Lock it once the accounts are filed, so nothing moves under them.',
      href: undefined,
    },
  ]

  const accounts = ctx.accounts.filter((a) => !a.archived && (a.type === 'expense' || a.type === 'income')).map((a) => ({ code: a.code, name: a.name, type: a.type }))
  const adjustments = ctx.adjustments.filter((a) => a.date >= fy.start && a.date <= fy.end)
  const names = new Map(ctx.accounts.map((a) => [a.code, a.name]))
  const assets = ctx.fixedAssets.filter((a) => a.purchaseDate <= fy.end).map((a) => assetValue(a, asAt, fy.start))

  return (
    <div className="space-y-6">
      {header}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={`/books/year-end?date=${previous.end}`} className="btn btn-ghost btn-sm">
            Previous year
          </Link>
          <span className="font-medium text-[color:var(--text)]">
            Year to {shortDate(fy.end)} {ended ? '' : '(in progress)'}
          </span>
          {fy.end !== current.end ? (
            <Link href="/books/year-end" className="btn btn-ghost btn-sm">
              This year
            </Link>
          ) : null}
        </div>
        <a href={`/api/books/year-end-pack?date=${fy.end}`} className="btn btn-primary">
          Download year end pack
        </a>
      </div>

      <div className="os-card p-6">
        <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Checklist</h2>
        <ul className="space-y-3">
          {allChecks.map((c) => (
            <li key={c.key} className="flex gap-3 text-sm">
              <span className={c.ok ? 'text-[var(--emerald-strong)]' : 'text-[var(--amber-strong)]'}>{c.ok ? '✓' : '!'}</span>
              <div>
                {c.href ? (
                  <Link href={c.href} className="font-medium text-[color:var(--text)] hover:text-[color:var(--accent-strong)]">
                    {c.title}
                  </Link>
                ) : (
                  <p className="font-medium text-[color:var(--text)]">{c.title}</p>
                )}
                <p className="text-[color:var(--text-3)]">{c.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="os-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Fixed asset register</h2>
          <AssetForm today={today} />
        </div>
        {assets.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">
            No assets. Add anything over £1,000 kept for more than a year, such as a laptop or a car. Smaller items stay as costs (6200).
          </p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Bought</th>
                <th>Method</th>
                <th className="text-right">Cost</th>
                <th className="text-right">Charge this year</th>
                <th className="text-right">Depreciation to date</th>
                <th className="text-right">Net book value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assets.map((v) => (
                <tr key={v.asset.id} id={v.asset.id} className={v.asset.disposedOn ? 'opacity-60' : undefined}>
                  <td>
                    <p className="font-medium text-[color:var(--text)]">{v.asset.name}</p>
                    <p className="text-xs text-[color:var(--text-3)]">
                      {v.asset.assetCode} {names.get(v.asset.assetCode) ?? ''}
                      {v.asset.disposedOn ? `, disposed ${shortDate(v.asset.disposedOn)}` : ''}
                    </p>
                  </td>
                  <td className="whitespace-nowrap">{shortDate(v.asset.purchaseDate)}</td>
                  <td className="text-[color:var(--text-2)]">
                    {v.asset.method === 'straight_line' ? `Straight line, ${v.asset.lifeMonths} months` : `Reducing balance, ${v.asset.ratePercent}%`}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(v.asset.cost)}</td>
                  <td className="text-right tabular-nums">{formatMoney(v.chargeInPeriod)}</td>
                  <td className="text-right tabular-nums">{formatMoney(v.depreciationToDate)}</td>
                  <td className="text-right tabular-nums">{formatMoney(v.netBookValue)}</td>
                  <td className="text-right">
                    <AssetActions id={v.asset.id} disposedOn={v.asset.disposedOn} today={today} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="os-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <div>
            <h2 className="text-base font-semibold text-[color:var(--text)]">Accruals and prepayments</h2>
            <p className="text-xs text-[color:var(--text-3)]">Costs and income that belong to this year but are billed in another. Each reverses the next day.</p>
          </div>
          <AdjustmentForm accounts={accounts} defaultDate={fy.end} />
        </div>
        {adjustments.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">None for this year. The accountancy fee for the year is the usual accrual.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Kind</th>
                <th>Account</th>
                <th>Description</th>
                <th className="text-right">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {adjustments.map((a) => (
                <tr key={a.id} id={a.id}>
                  <td className="whitespace-nowrap">{shortDate(a.date)}</td>
                  <td>{ADJUSTMENT_LABELS[a.kind].split(':')[0]}</td>
                  <td>
                    {a.accountCode} {names.get(a.accountCode) ?? ''}
                  </td>
                  <td>
                    {a.description}
                    {a.reverse ? '' : <span className="text-xs text-[color:var(--text-3)]"> (no reversal)</span>}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(a.amount)}</td>
                  <td className="text-right">
                    <DeleteAdjustmentButton id={a.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[color:var(--text)]">Corporation tax estimate</h2>
            <BookTaxButton date={fy.end} amount={Math.abs(tax.toBook) < 1 ? 0 : tax.toBook} />
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-[color:var(--text-2)]">Profit before tax</span>
              <span className="tabular-nums">{formatMoney(tax.profitBeforeTax)}</span>
            </div>
            {tax.addBack.map((a) => (
              <div key={a.label} className="flex justify-between">
                <span className="text-[color:var(--text-2)]">Add: {a.label}</span>
                <span className="tabular-nums">{formatMoney(a.amount)}</span>
              </div>
            ))}
            {tax.allowances.map((a) => (
              <div key={a.label} className="flex justify-between">
                <span className="text-[color:var(--text-2)]">Less: {a.label}</span>
                <span className="tabular-nums">-{formatMoney(a.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-[color:var(--border)] pt-1.5 font-medium">
              <span>Taxable profit</span>
              <span className="tabular-nums">{formatMoney(tax.taxableProfit)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>{tax.rate}</span>
              <span className="tabular-nums">{formatMoney(tax.tax)}</span>
            </div>
            <div className="flex justify-between text-[color:var(--text-3)]">
              <span>Already booked</span>
              <span className="tabular-nums">{formatMoney(tax.booked)}</span>
            </div>
          </div>
          <p className="mt-3 text-xs text-[color:var(--text-3)]">
            Payable by {shortDate(taxDueDate(fy.end))}. Return due {shortDate(`${Number(fy.end.slice(0, 4)) + 1}${fy.end.slice(4)}`)}. An estimate: losses brought
            forward, balancing charges and other adjustments are for the accountant.
          </p>
        </div>

        <div className="os-card p-6">
          <h2 className="mb-1 text-base font-semibold text-[color:var(--text)]">Lock the books</h2>
          <p className="mb-3 text-sm text-[color:var(--text-3)]">
            Nothing dated on or before the lock date can be added, changed or removed in journals, bills, the asset register or adjustments. Code bank lines and
            expenses before you lock.
          </p>
          <LockDateControl lockDate={ctx.lockDate} suggested={fy.end} />
        </div>
      </div>
    </div>
  )
}
