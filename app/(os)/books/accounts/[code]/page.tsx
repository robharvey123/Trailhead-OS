import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { ACCOUNT_TYPE_LABELS, SUBTYPE_LABELS, accountStatement, financialYear, type Posting } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Account' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))
const isDate = (v: string | undefined) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '')

/** Where a posting came from, as a link. */
function sourceHref(p: Posting): string | null {
  switch (p.source.kind) {
    case 'invoice':
      return `/invoicing/${p.source.id}`
    case 'expense':
      return `/expenses/${p.source.id}`
    case 'journal':
      return `/books/journals#${p.source.id}`
    case 'bank':
      return '/expenses/bank?tab=all'
    case 'bill':
      return `/books/bills#${p.source.id}`
    case 'asset':
    case 'adjustment':
      return `/books/year-end#${p.source.id}`
    default:
      return null
  }
}

const SOURCE_LABEL: Record<Posting['source']['kind'], string> = {
  invoice: 'Invoice',
  payment: 'Payment',
  expense: 'Expense',
  bank: 'Bank',
  journal: 'Journal',
  currency: 'Currency',
  bill: 'Bill',
  asset: 'Fixed asset',
  adjustment: 'Adjustment',
}

export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>
  searchParams?: Promise<{ from?: string; to?: string }>
}) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const { code } = await params
  const resolved = searchParams ? await searchParams : undefined
  const ctx = await loadLedger(supabase as unknown as SupabaseClient)
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Finance" title="Account" tabs={<BooksTabs active="/books/accounts" />} />
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }
  const account = ctx.accounts.find((a) => a.code === code)
  if (!account) notFound()

  const to = isDate(resolved?.to) ? (resolved?.to as string) : londonToday()
  const from = isDate(resolved?.from) ? (resolved?.from as string) : financialYear(to, ctx.yearEnd).start
  const st = accountStatement(ctx.ledger, account, from, to, ctx.yearEnd)
  const sign = (n: number) => `${formatMoney(Math.abs(n))} ${n > 0 ? 'Dr' : n < 0 ? 'Cr' : ''}`.trim()

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${ACCOUNT_TYPE_LABELS[account.type]}, ${SUBTYPE_LABELS[account.subtype] ?? account.subtype}`}
        title={`${account.code} ${account.name}`}
        back={{ href: '/books/accounts', label: 'Accounts' }}
        tabs={<BooksTabs active="/books/accounts" />}
      />

      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="text-sm">
          <span className="field-label block">From</span>
          <input type="date" name="from" defaultValue={from} className="os-input" />
        </label>
        <label className="text-sm">
          <span className="field-label block">To</span>
          <input type="date" name="to" defaultValue={to} className="os-input" />
        </label>
        <button type="submit" className="btn btn-ghost">
          Show
        </button>
      </form>

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          ['Opening', sign(st.opening)],
          ['Debits', formatMoney(st.debits)],
          ['Credits', formatMoney(st.credits)],
          ['Closing', sign(st.closing)],
        ].map(([label, value]) => (
          <div key={label} className="os-card p-4">
            <p className="field-label">{label}</p>
            <p className="text-lg font-semibold tabular-nums text-[color:var(--text)]">{value}</p>
          </div>
        ))}
      </div>

      <div className="os-card overflow-x-auto p-0">
        {st.lines.length === 0 ? (
          <p className="p-6 text-sm text-[color:var(--text-3)]">Nothing posted to this account in the period.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Source</th>
                <th>Description</th>
                <th className="text-right">Debit</th>
                <th className="text-right">Credit</th>
                <th className="text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {st.lines.map((l, i) => {
                const href = sourceHref(l)
                return (
                  <tr key={`${l.source.id}-${i}`}>
                    <td className="whitespace-nowrap">{shortDate(l.date)}</td>
                    <td>
                      {href ? (
                        <Link href={href} className="hover:text-[color:var(--accent-strong)]">
                          {SOURCE_LABEL[l.source.kind]}
                        </Link>
                      ) : (
                        SOURCE_LABEL[l.source.kind]
                      )}
                    </td>
                    <td>{l.description}</td>
                    <td className="text-right tabular-nums">{l.amount > 0 ? formatMoney(l.amount) : ''}</td>
                    <td className="text-right tabular-nums">{l.amount < 0 ? formatMoney(-l.amount) : ''}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{sign(l.balance)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
