import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import { AddAccountForm, ArchiveButton, YearEndForm } from '@/components/os/LedgerAccountsClient'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { ACCOUNT_TYPE_LABELS, SUBTYPE_LABELS, financialYear, trialBalance, type AccountType } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Chart of accounts' }
export const dynamic = 'force-dynamic'

const TYPES: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense']
const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export default async function AccountsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const ctx = await loadLedger(supabase as unknown as SupabaseClient)
  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Chart of accounts"
      description="Every nominal account, with its balance today. Click one to see what is posted to it."
      actions={ctx.ready ? <AddAccountForm /> : null}
      tabs={<BooksTabs active="/books/accounts" />}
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

  const today = londonToday()
  const fy = financialYear(today, ctx.yearEnd)
  const balances = new Map(trialBalance(ctx.ledger, ctx.accounts, today, ctx.yearEnd).map((b) => [b.account.code, b.balance]))

  return (
    <div className="space-y-6">
      {header}

      <div className="os-card p-5">
        <h2 className="text-base font-semibold text-[color:var(--text)]">Financial year</h2>
        <p className="mb-3 text-sm text-[color:var(--text-3)]">
          This year runs {dateFmt.format(new Date(`${fy.start}T00:00:00Z`))} to {dateFmt.format(new Date(`${fy.end}T00:00:00Z`))}. Use the accounting reference date
          Companies House holds for the company.
        </p>
        <YearEndForm month={ctx.yearEnd.month} day={ctx.yearEnd.day} booksStart={ctx.booksStart} />
      </div>

      {TYPES.map((type) => {
        const accounts = ctx.accounts.filter((a) => a.type === type)
        if (accounts.length === 0) return null
        return (
          <div key={type} className="os-card overflow-x-auto p-0">
            <h2 className="px-4 pt-4 text-base font-semibold text-[color:var(--text)]">{ACCOUNT_TYPE_LABELS[type]}</h2>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Account</th>
                  <th>Group</th>
                  <th className="text-right">Balance</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const balance = balances.get(a.code) ?? 0
                  return (
                    <tr key={a.code} className={a.archived ? 'opacity-50' : undefined}>
                      <td className="tabular-nums">{a.code}</td>
                      <td>
                        <Link href={`/books/accounts/${a.code}`} className="hover:text-[color:var(--accent-strong)]">
                          {a.name}
                        </Link>
                        {a.archived ? <span className="ml-2 text-xs text-[color:var(--text-3)]">Archived</span> : null}
                      </td>
                      <td className="text-[color:var(--text-3)]">{SUBTYPE_LABELS[a.subtype] ?? a.subtype}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">
                        {balance === 0 ? '' : `${formatMoney(Math.abs(balance))} ${balance > 0 ? 'Dr' : 'Cr'}`}
                      </td>
                      <td className="text-right">{a.system ? null : <ArchiveButton code={a.code} archived={a.archived} />}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}
