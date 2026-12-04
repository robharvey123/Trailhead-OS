import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import {
  AGE_BUCKETS,
  agedReport,
  averageWeeklySpend,
  billLabel,
  billState,
  cashForecast,
  type AgedItem,
  type AgedReport,
} from '@/lib/books/bills'
import { listBillPayments, listOpenInvoiceItems } from '@/lib/books/bills-data'
import { londonToday } from '@/lib/books/data'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'
import { roundMoney } from '@/lib/types'

export const metadata = { title: 'Aged debtors and creditors' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))
const money = (v: number) => (v === 0 ? '-' : formatMoney(v))

function AgedTable({ title, report, empty }: { title: string; report: AgedReport; empty: string }) {
  return (
    <div className="os-card overflow-x-auto p-0">
      <div className="flex items-baseline justify-between px-4 pt-4">
        <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
        <span className="text-sm tabular-nums text-[color:var(--text-2)]">{formatMoney(report.total)}</span>
      </div>
      {report.parties.length === 0 ? (
        <p className="p-4 text-sm text-[color:var(--text-3)]">{empty}</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              {AGE_BUCKETS.map((b) => (
                <th key={b.key} className="text-right">
                  {b.label}
                </th>
              ))}
              <th className="text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {report.parties.map((p) => (
              <tr key={p.party}>
                <td>
                  <p className="font-medium text-[color:var(--text)]">{p.party}</p>
                  <p className="text-xs text-[color:var(--text-3)]">
                    {p.items.map((i, n) => (
                      <span key={i.id}>
                        {n > 0 ? ', ' : ''}
                        <Link href={i.href} className="hover:text-[color:var(--accent-strong)]">
                          {i.reference}
                        </Link>
                      </span>
                    ))}
                  </p>
                </td>
                {AGE_BUCKETS.map((b) => (
                  <td key={b.key} className={`text-right tabular-nums ${b.key !== 'current' && p.buckets[b.key] > 0 ? 'text-[var(--amber-strong)]' : ''}`}>
                    {money(p.buckets[b.key])}
                  </td>
                ))}
                <td className="text-right font-medium tabular-nums">{formatMoney(p.total)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td>Total</td>
              {AGE_BUCKETS.map((b) => (
                <td key={b.key} className="text-right tabular-nums">
                  {money(report.totals[b.key])}
                </td>
              ))}
              <td className="text-right tabular-nums">{formatMoney(report.total)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  )
}

export default async function AgedPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Aged debtors, creditors and cash forecast"
      description="Who owes what and for how long, and where cash lands over the next 13 weeks. All figures in pounds."
      tabs={<BooksTabs active="/books/aged" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const [ctx, invoiceItems, payments] = await Promise.all([loadLedger(db), listOpenInvoiceItems(db), listBillPayments(db)])
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }

  const today = londonToday()
  const openBills = ctx.bills.map((b) => billState(b, payments, today)).filter((s) => s.status !== 'paid' && s.status !== 'void')
  const billItems: AgedItem[] = openBills.map((s) => ({
    id: s.bill.id,
    party: s.bill.supplier,
    reference: s.bill.reference || shortDate(s.bill.issueDate),
    dueDate: s.bill.dueDate,
    currency: s.bill.currency,
    outstanding: s.outstanding,
    outstandingGbp: s.outstandingGbp,
    href: `/books/bills#${s.bill.id}`,
  }))
  const debtors = agedReport(invoiceItems, today)
  const creditors = agedReport(billItems, today)

  // Opening cash: what the bank reports for pound accounts; for currency
  // accounts, their pound value in the ledger.
  const byCode = new Map(ctx.accounts.map((a) => [a.code, a]))
  const bankBook = new Map<string, number>()
  for (const p of ctx.ledger.postings) {
    if (p.date > today) continue
    const a = byCode.get(p.code)
    if (a?.bankAccountId) bankBook.set(a.bankAccountId, (bankBook.get(a.bankAccountId) ?? 0) + p.amount)
  }
  const openingCash = roundMoney(ctx.bankAccounts.reduce((s, b) => s + (b.currency === 'GBP' ? b.balance : bankBook.get(b.id) ?? 0), 0))

  // Running costs paid in the last 12 weeks: expenses and bank lines coded to
  // cost accounts. Journals (salary, depreciation) and bill payments are left out.
  const costs = ctx.ledger.postings
    .filter((p) => (p.source.kind === 'expense' || p.source.kind === 'bank') && byCode.get(p.code)?.type === 'expense' && p.amount > 0)
    .map((p) => ({ date: p.date, amountGbp: p.amount }))
  const weeklyRegular = averageWeeklySpend(costs, today)

  const forecast = cashForecast({
    asAt: today,
    openingCash,
    receipts: invoiceItems.map((i) => ({ date: i.dueDate, label: `${i.reference} ${i.party}`.trim(), amountGbp: i.outstandingGbp, href: i.href })),
    bills: openBills.map((s) => ({ date: s.bill.dueDate, label: billLabel(s.bill), amountGbp: s.outstandingGbp, href: `/books/bills#${s.bill.id}` })),
    weeklyRegular,
  })

  return (
    <div className="space-y-6">
      {header}

      <AgedTable title="Aged debtors" report={debtors} empty="No unpaid invoices." />
      <AgedTable title="Aged creditors" report={creditors} empty="No unpaid bills. Enter supplier bills under Bills." />

      <div className="os-card overflow-x-auto p-0">
        <div className="px-4 pt-4">
          <h2 className="text-base font-semibold text-[color:var(--text)]">13 week cash forecast</h2>
          <p className="mt-1 text-xs text-[color:var(--text-3)]">
            Starts from {formatMoney(openingCash)} in the bank. Adds unpaid invoices on their due dates, takes off unpaid bills on theirs, and{' '}
            {formatMoney(weeklyRegular)} a week of running costs (the average of the last 12 weeks). Overdue items land in the first week. Salary,
            dividends and tax are not included.
          </p>
          <p className={`mt-2 text-sm ${forecast.lowest.balance < 0 ? 'text-[var(--red-strong)]' : 'text-[color:var(--text-2)]'}`}>
            Lowest point: {formatMoney(forecast.lowest.balance)}, week of {shortDate(forecast.lowest.week)}.
          </p>
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Week of</th>
              <th className="text-right">Opening</th>
              <th className="text-right">Invoices due in</th>
              <th className="text-right">Bills due out</th>
              <th className="text-right">Running costs</th>
              <th className="text-right">Closing</th>
            </tr>
          </thead>
          <tbody>
            {forecast.weeks.map((w) => (
              <tr key={w.start}>
                <td className="whitespace-nowrap">
                  {shortDate(w.start)}
                  {[...w.receiptItems, ...w.billItems].length > 0 ? (
                    <p className="max-w-[22rem] text-xs text-[color:var(--text-3)]">
                      {w.receiptItems.map((f) => `+ ${f.label}`).concat(w.billItems.map((f) => `- ${f.label}`)).join(' · ')}
                    </p>
                  ) : null}
                </td>
                <td className="text-right tabular-nums">{formatMoney(w.opening)}</td>
                <td className="text-right tabular-nums text-[var(--emerald-strong)]">{money(w.receipts)}</td>
                <td className="text-right tabular-nums">{w.billsDue ? `-${formatMoney(w.billsDue)}` : '-'}</td>
                <td className="text-right tabular-nums">{w.regular ? `-${formatMoney(w.regular)}` : '-'}</td>
                <td className={`text-right font-medium tabular-nums ${w.closing < 0 ? 'text-[var(--red-strong)]' : ''}`}>{formatMoney(w.closing)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
