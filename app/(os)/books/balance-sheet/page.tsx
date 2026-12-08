import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { bankChecks, ledgerChecks } from '@/lib/books/checks'
import { londonToday } from '@/lib/books/data'
import { balanceSheet, financialYear, ledgerProfitAndLoss, type BalanceSheetSection } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Balance sheet' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

function Line({ label, value, strong, href }: { label: string; value: number; strong?: boolean; href?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className={strong ? 'font-semibold text-[color:var(--text)]' : 'text-[color:var(--text-2)]'}>
        {href ? (
          <Link href={href} className="hover:text-[color:var(--accent-strong)]">
            {label}
          </Link>
        ) : (
          label
        )}
      </span>
      <span className={`tabular-nums ${strong ? 'font-semibold' : 'font-medium'} text-[color:var(--text)]`}>{formatMoney(value)}</span>
    </div>
  )
}

function Section({ section, totalLabel }: { section: BalanceSheetSection; totalLabel?: string }) {
  if (section.lines.length === 0) return null
  return (
    <div className="mt-4">
      <p className="field-label mb-1">{section.label}</p>
      {section.lines.map((l) => (
        <Line key={l.code} label={`${l.code} ${l.name}`} value={l.amount} href={`/books/accounts/${l.code}`} />
      ))}
      <div className="border-t border-[color:var(--border)]">
        <Line label={totalLabel ?? `Total ${section.label.toLowerCase()}`} value={section.total} strong />
      </div>
    </div>
  )
}

export default async function BalanceSheetPage({ searchParams }: { searchParams?: Promise<{ date?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const resolved = searchParams ? await searchParams : undefined
  const today = londonToday()
  const asAt = /^\d{4}-\d{2}-\d{2}$/.test(resolved?.date ?? '') ? (resolved?.date as string) : today

  const ctx = await loadLedger(supabase as unknown as SupabaseClient)
  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Balance sheet"
      description="What the company owns and owes, from the ledger. Income and costs before this financial year are rolled into retained earnings."
      tabs={<BooksTabs active="/books/balance-sheet" />}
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
  const bs = balanceSheet(ctx.ledger, ctx.accounts, asAt, ctx.yearEnd)
  const pnl = ledgerProfitAndLoss(ctx.ledger, ctx.accounts, fy.start, asAt)
  const checks = ledgerChecks(ctx.ledger, ctx.accounts, asAt, ctx.yearEnd)
  const banks = bankChecks(ctx.ledger, ctx.accounts, ctx.bankAccounts, asAt, ctx.yearEnd)
  const hasOpening = ctx.ledger.postings.some((p) => p.source.kind === 'journal')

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
        <Link href={`/books/balance-sheet?date=${fy.end}`} className="btn btn-ghost">
          Year end {longDate(fy.end)}
        </Link>
      </form>

      {!hasOpening ? (
        <div className="os-card border-l-4 border-l-[var(--amber-strong)] p-4 text-sm text-[color:var(--text-2)]">
          No opening balances yet, so the bank and the director&apos;s loan start from nil. Add them from FreeAgent&apos;s trial balance on the{' '}
          <Link href="/books/journals" className="text-[color:var(--accent-strong)]">
            Journals
          </Link>{' '}
          page.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card p-6">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Balance sheet at {longDate(asAt)}</h2>
          <Section section={bs.fixedAssets} />
          <Section section={bs.currentAssets} />
          <Section section={bs.currentLiabilities} />
          <div className="mt-4 border-t border-[color:var(--border)]">
            <Line label="Net current assets" value={bs.netCurrentAssets} strong />
          </div>
          <Section section={bs.longTermLiabilities} />
          <div className="mt-2 border-t-2 border-[color:var(--text)]">
            <Line label="Net assets" value={bs.netAssets} strong />
          </div>
          <Section section={bs.equity} totalLabel="Capital and reserves brought forward" />
          <Line label={`Profit for the year from ${longDate(fy.start)}`} value={bs.profitForYear} />
          <div className="border-t-2 border-[color:var(--text)]">
            <Line label="Total equity" value={bs.totalEquity} strong />
          </div>
          {bs.difference !== 0 ? (
            <p className="mt-3 text-sm text-[var(--red-strong)]">Out of balance by {formatMoney(bs.difference)}. Check the journals.</p>
          ) : null}
        </div>

        <div className="space-y-6">
          <div className="os-card p-6">
            <h2 className="mb-2 text-base font-semibold text-[color:var(--text)]">Checks</h2>
            <ul className="space-y-3">
              {checks.map((c) => (
                <li key={c.key} className="flex gap-3 text-sm">
                  <span aria-hidden="true" className={c.ok ? 'text-[var(--emerald-strong)]' : 'text-[var(--amber-strong)]'}>
                    {c.ok ? '✓' : '!'}
                  </span>
                  <span>
                    <span className="font-medium text-[color:var(--text)]">
                      {c.href && !c.ok ? (
                        <Link href={c.href} className="hover:text-[color:var(--accent-strong)]">
                          {c.title}
                        </Link>
                      ) : (
                        c.title
                      )}
                    </span>
                    <span className="block text-[color:var(--text-3)]">{c.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="os-card p-6">
            <h2 className="mb-1 text-base font-semibold text-[color:var(--text)]">Bank accounts</h2>
            <p className="mb-3 text-xs text-[color:var(--text-3)]">Ledger balance against what the bank last reported. They agree once opening balances are in and every line is in the feed.</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[color:var(--text-3)]">
                  <th className="py-1.5 pr-3 font-medium">Account</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Ledger (GBP)</th>
                  <th className="py-1.5 text-right font-medium">Bank</th>
                </tr>
              </thead>
              <tbody>
                {banks.map((b) => {
                  const agrees = b.currency === 'GBP' ? Math.abs(b.ledger - b.bank) < 0.005 : null
                  return (
                    <tr key={b.code} className="border-t border-[color:var(--border)]">
                      <td className="py-1.5 pr-3">
                        <Link href={`/books/accounts/${b.code}`} className="hover:text-[color:var(--accent-strong)]">
                          {b.code} {b.name}
                        </Link>
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(b.ledger)}</td>
                      <td
                        className={`py-1.5 text-right tabular-nums ${agrees === false ? 'text-[var(--amber-strong)]' : ''}`}
                        title={agrees === false ? 'Does not agree with the ledger' : undefined}
                      >
                        {formatMoney(b.bank, b.currency)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="os-card p-6">
            <h2 className="mb-2 text-base font-semibold text-[color:var(--text)]">
              Profit and loss, {longDate(fy.start)} to {longDate(asAt)}
            </h2>
            {pnl.sections.map((s) => (
              <div key={s.subtype} className="mt-2">
                <p className="field-label mb-1">{s.label}</p>
                {s.lines.map((l) => (
                  <Line key={l.code} label={`${l.code} ${l.name}`} value={l.amount} href={`/books/accounts/${l.code}`} />
                ))}
              </div>
            ))}
            <div className="mt-2 border-t border-[color:var(--border)]">
              <Line label="Income" value={pnl.income} />
              <Line label="Costs" value={pnl.costs} />
              <Line label="Profit before tax" value={pnl.profit} strong />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
