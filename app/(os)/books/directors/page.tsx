import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import { AddShareholderForm, DeclareDividendForm, DeleteDividendButton, HolderActions, SalaryForm } from '@/components/os/DirectorsClient'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { BIK_THRESHOLD, distributableReserves, loanSummary, s455Rate } from '@/lib/books/directors'
import { listDividends, listShareholders } from '@/lib/books/directors-data'
import { CODES } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Directors' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

/** Loan balance as the director sees it: what they owe the company, or what it owes them. */
function loanText(balance: number) {
  if (balance === 0) return 'Nil'
  return balance > 0 ? `${formatMoney(balance)} owed to the company` : `${formatMoney(-balance)} owed to them`
}

export default async function DirectorsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Directors and shareholders"
      description="Loan accounts, dividends and salary. Explain money to and from a director in the bank feed to their loan account."
      tabs={<BooksTabs active="/books/directors" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const ctx = await loadLedger(db)
  let holders, dividends
  try {
    ;[holders, dividends] = await Promise.all([listShareholders(db), listDividends(db)])
  } catch (err) {
    return (
      <div className="space-y-6">
        {header}
        {ctx.ready ? (
          <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
            Run <code>supabase/migrations/20261205110000_books_directors.sql</code> in the Supabase SQL editor, then reload this page.
            <p className="mt-2 text-xs text-[color:var(--text-3)]">{err instanceof Error ? err.message : ''}</p>
          </div>
        ) : (
          <LedgerNotReady error={ctx.error} />
        )}
      </div>
    )
  }
  if (!ctx.ready) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={ctx.error} />
      </div>
    )
  }

  const today = londonToday()
  const reserves = distributableReserves(ctx.ledger, ctx.accounts, today, ctx.yearEnd)
  const names = new Map(holders.map((h) => [h.id, h.name]))
  const loanCodes = [...holders.filter((h) => h.dlaCode).map((h) => ({ code: h.dlaCode as string, name: h.name })), { code: CODES.directorLoan, name: 'Shared, not yet split' }]
  const loans = loanCodes.map((l) => ({ ...l, summary: loanSummary(ctx.ledger, l.code, today, ctx.yearEnd) }))

  return (
    <div className="space-y-6">
      {header}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card p-6">
          <h2 className="mb-3 text-base font-semibold text-[color:var(--text)]">Loan accounts</h2>
          <ul className="space-y-4">
            {loans
              .filter((l) => l.code !== CODES.directorLoan || l.summary.balance !== 0 || l.summary.overdrawnAtYearEnd > 0)
              .map((l) => {
                const s = l.summary
                return (
                  <li key={l.code} className="text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <Link href={`/books/accounts/${l.code}`} className="font-medium text-[color:var(--text)] hover:text-[color:var(--accent-strong)]">
                        {l.code} {l.name}
                      </Link>
                      <span className={`tabular-nums ${s.balance > 0 ? 'text-[var(--amber-strong)]' : 'text-[color:var(--text)]'}`}>{loanText(s.balance)}</span>
                    </div>
                    {s.overdrawnAtYearEnd > 0 && s.s455AtRisk > 0 ? (
                      <p className="mt-1 text-[var(--red-strong)]">
                        Overdrawn by {formatMoney(s.overdrawnAtYearEnd)} at {shortDate(s.lastYearEnd)}. Repay {formatMoney(s.s455AtRisk / s455Rate(s.lastYearEnd))} by{' '}
                        {shortDate(s.s455Due)} or the company pays {formatMoney(s.s455AtRisk)} s455 tax ({(s455Rate(s.lastYearEnd) * 100).toFixed(2)}%), refundable once repaid.
                      </p>
                    ) : null}
                    {s.balance > 0 && s.overdrawnAtYearEnd === 0 ? (
                      <p className="mt-1 text-[color:var(--text-3)]">
                        Overdrawn now. Clear it by the year end, with a dividend, salary or repayment, to avoid s455 tax nine months later.
                      </p>
                    ) : null}
                    {s.benefitInKind ? (
                      <p className="mt-1 text-[var(--amber-strong)]">
                        Overdrawn by more than {formatMoney(BIK_THRESHOLD)} this year: a benefit in kind on a P11D unless interest is charged at the official rate.
                      </p>
                    ) : null}
                  </li>
                )
              })}
          </ul>
          {holders.every((h) => !h.dlaCode) ? (
            <p className="mt-3 text-sm text-[color:var(--text-3)]">Add each director with their own loan account so money in and out can be split between them.</p>
          ) : null}
        </div>

        <div className="os-card p-6">
          <h2 className="mb-1 text-base font-semibold text-[color:var(--text)]">Available for dividends</h2>
          <p className="mb-3 text-xs text-[color:var(--text-3)]">From the ledger today. Only as right as the books: clear suspense first.</p>
          <div className="space-y-1.5 text-sm">
            {[
              ['Retained profit brought forward, less dividends', reserves.broughtForward],
              ['Profit this year so far', reserves.profitForYear],
              ['Less estimated corporation tax', -reserves.taxEstimate],
            ].map(([label, value]) => (
              <div key={label as string} className="flex justify-between">
                <span className="text-[color:var(--text-2)]">{label}</span>
                <span className="tabular-nums">{formatMoney(value as number)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-[color:var(--border)] pt-1.5 font-semibold">
              <span>Available</span>
              <span className="tabular-nums">{formatMoney(reserves.available)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="os-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-base font-semibold text-[color:var(--text)]">People</h2>
          <AddShareholderForm />
        </div>
        {holders.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">Nobody yet. Add each director and shareholder, with the shares on the register.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Class</th>
                <th>Loan account</th>
                <th className="text-right">Shares</th>
              </tr>
            </thead>
            <tbody>
              {holders.map((h) => (
                <tr key={h.id} className={h.archived ? 'opacity-50' : undefined}>
                  <td>{h.name}</td>
                  <td className="text-[color:var(--text-3)]">{[h.isDirector ? 'Director' : null, h.shares > 0 ? 'Shareholder' : null].filter(Boolean).join(', ') || '-'}</td>
                  <td>{h.shareClass}</td>
                  <td>
                    {h.dlaCode ? (
                      <Link href={`/books/accounts/${h.dlaCode}`} className="hover:text-[color:var(--accent-strong)]">
                        {h.dlaCode}
                      </Link>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="text-right">
                    <HolderActions id={h.id} shares={h.shares} hasLoan={Boolean(h.dlaCode)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <DeclareDividendForm holders={holders} available={reserves.available} today={today} />
        <SalaryForm holders={holders} today={today} />
      </div>

      <div className="os-card overflow-x-auto p-0">
        <h2 className="px-4 pt-4 text-base font-semibold text-[color:var(--text)]">Dividends</h2>
        {dividends.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">No dividends declared yet.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Date</th>
                <th>Per share</th>
                <th className="text-right">Total</th>
                <th>Paperwork</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {dividends.map((d) => (
                <tr key={d.id}>
                  <td>DIV-{d.number}</td>
                  <td className="whitespace-nowrap">{shortDate(d.declaredOn)}</td>
                  <td>
                    £{d.perShare} {d.shareClass}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(d.total)}</td>
                  <td className="text-sm">
                    <a href={`/api/books/dividends/${d.id}/minutes`} target="_blank" rel="noreferrer" className="text-[color:var(--accent-strong)]">
                      Board minute
                    </a>
                    {d.allocations.map((a) => (
                      <a
                        key={a.shareholderId}
                        href={`/api/books/dividends/${d.id}/voucher?holder=${a.shareholderId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-3 text-[color:var(--accent-strong)]"
                      >
                        Voucher, {names.get(a.shareholderId) ?? 'holder'}
                      </a>
                    ))}
                  </td>
                  <td className="text-right">
                    <DeleteDividendButton id={d.id} />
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
