import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import { BillActions, BillForm } from '@/components/os/BillsClient'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { BILL_STATUS_LABELS, billState, type BillStatus } from '@/lib/books/bills'
import { listBillPayments, listBills } from '@/lib/books/bills-data'
import { londonToday } from '@/lib/books/data'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatCurrencyWithCode } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Bills' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

const STATUS_CLASS: Record<BillStatus, string> = {
  due: 'text-[color:var(--text-2)]',
  overdue: 'text-[var(--red-strong)]',
  part_paid: 'text-[var(--amber-strong)]',
  paid: 'text-[var(--emerald-strong)]',
  void: 'text-[color:var(--text-3)]',
}

const FILTERS = [
  { value: 'open', label: 'To pay' },
  { value: 'paid', label: 'Paid' },
  { value: 'all', label: 'All' },
] as const

export default async function BillsPage({ searchParams }: { searchParams?: Promise<{ show?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')
  const requested = searchParams ? (await searchParams).show : undefined
  const show = FILTERS.find((f) => f.value === requested)?.value ?? 'open'

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Bills"
      description="What the company owes suppliers. A bill hits the books on its date; pay it from the bank feed with Pay bill."
      tabs={<BooksTabs active="/books/bills" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const [ctx, list, payments] = await Promise.all([loadLedger(db), listBills(db), listBillPayments(db)])
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }
  if (!list.ready) {
    return (
      <div className="space-y-6">
        {header}
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
          Run <code>supabase/migrations/20261205120000_books_bills.sql</code> in the Supabase SQL editor, then reload this page.
          <p className="mt-2 text-xs text-[color:var(--text-3)]">{list.error}</p>
        </div>
      </div>
    )
  }

  const today = londonToday()
  const states = list.bills.map((b) => billState(b, payments, today))
  const open = states.filter((s) => s.status !== 'paid' && s.status !== 'void')
  const owed = open.reduce((s, b) => s + b.outstandingGbp, 0)
  const overdue = open.filter((s) => s.daysOverdue > 0).reduce((s, b) => s + b.outstandingGbp, 0)
  const dueSoon = open.filter((s) => s.daysOverdue === 0 && s.bill.dueDate <= addDays(today, 14)).reduce((s, b) => s + b.outstandingGbp, 0)
  const shown = states
    .filter((s) => (show === 'all' ? true : show === 'paid' ? s.status === 'paid' : s.status !== 'paid' && s.status !== 'void'))
    .sort((a, b) => (show === 'paid' ? b.bill.issueDate.localeCompare(a.bill.issueDate) : a.bill.dueDate.localeCompare(b.bill.dueDate)))

  const costAccounts = ctx.accounts
    .filter((a) => !a.archived && !a.bankAccountId && (a.type === 'expense' || (a.type === 'asset' && a.subtype === 'fixed_asset')))
    .map((a) => ({ code: a.code, name: a.name }))
  const loanAccounts = ctx.accounts.filter((a) => !a.archived && a.subtype === 'director').map((a) => ({ code: a.code, name: `${a.code} ${a.name}` }))
  const accountNames = new Map(ctx.accounts.map((a) => [a.code, a.name]))

  return (
    <div className="space-y-6">
      {header}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          ['Owed to suppliers', owed, 'text-[color:var(--text)]'],
          ['Overdue', overdue, overdue > 0 ? 'text-[var(--red-strong)]' : 'text-[color:var(--text)]'],
          ['Due in the next 14 days', dueSoon, 'text-[color:var(--text)]'],
        ].map(([label, value, cls]) => (
          <div key={label as string} className="os-card p-4">
            <p className="os-label">{label}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${cls}`}>{formatMoney(value as number)}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-sm">
          {FILTERS.map((f) => (
            <Link
              key={f.value}
              href={f.value === 'open' ? '/books/bills' : `/books/bills?show=${f.value}`}
              className={`rounded-pill border px-3 py-1.5 ${show === f.value ? 'border-[color:var(--accent)] text-[color:var(--accent-strong)]' : 'border-[color:var(--border)] text-[color:var(--text-2)]'}`}
            >
              {f.label}
            </Link>
          ))}
          <Link href="/books/aged" className="rounded-pill border border-[color:var(--border)] px-3 py-1.5 text-[color:var(--text-2)]">
            Aged debtors, creditors and cash forecast
          </Link>
        </div>
      </div>

      <BillForm costAccounts={costAccounts} today={today} vatRegistered={ctx.vatRegistered} />

      <div className="os-card overflow-x-auto p-0">
        {shown.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">{show === 'open' ? 'Nothing to pay.' : 'No bills here.'}</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Bill date</th>
                <th>Due</th>
                <th>Account</th>
                <th className="text-right">Total</th>
                <th className="text-right">Outstanding</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.bill.id} id={s.bill.id} className={s.status === 'void' ? 'opacity-50' : undefined}>
                  <td>
                    <p className="font-medium text-[color:var(--text)]">
                      {s.bill.supplier}
                      {s.bill.reference ? <span className="font-normal text-[color:var(--text-3)]"> {s.bill.reference}</span> : null}
                    </p>
                    {s.bill.description ? <p className="text-xs text-[color:var(--text-3)]">{s.bill.description}</p> : null}
                  </td>
                  <td className="whitespace-nowrap">{shortDate(s.bill.issueDate)}</td>
                  <td className="whitespace-nowrap">{shortDate(s.bill.dueDate)}</td>
                  <td>
                    <Link href={`/books/accounts/${s.bill.ledgerCode}`} className="hover:text-[color:var(--accent-strong)]">
                      {s.bill.ledgerCode} {accountNames.get(s.bill.ledgerCode) ?? ''}
                    </Link>
                  </td>
                  <td className="text-right tabular-nums">{formatCurrencyWithCode(s.total, s.bill.currency)}</td>
                  <td className="text-right tabular-nums">{s.outstanding > 0 ? formatCurrencyWithCode(s.outstanding, s.bill.currency) : '-'}</td>
                  <td className={`whitespace-nowrap ${STATUS_CLASS[s.status]}`}>
                    {BILL_STATUS_LABELS[s.status]}
                    {s.status === 'overdue' ? ` ${s.daysOverdue}d` : ''}
                    {s.bill.paidPersonallyOn ? <p className="text-xs text-[color:var(--text-3)]">Paid personally {shortDate(s.bill.paidPersonallyOn)}</p> : null}
                    {s.payments.length > 0 ? (
                      <p className="text-xs text-[color:var(--text-3)]">
                        From the bank {s.payments.map((p) => shortDate(p.date)).join(', ')}
                      </p>
                    ) : null}
                  </td>
                  <td className="text-right">
                    <BillActions
                      id={s.bill.id}
                      status={s.status}
                      paidPersonally={Boolean(s.bill.paidPersonallyOn)}
                      hasBankPayment={s.payments.length > 0}
                      loanAccounts={loanAccounts}
                      today={today}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
