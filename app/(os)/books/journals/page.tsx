import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import JournalForm, { DeleteJournalButton } from '@/components/os/JournalForm'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { financialYear } from '@/lib/books/ledger'
import { listLedgerAccounts, loadYearEnd } from '@/lib/books/ledger-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Journals' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

interface JournalRow {
  id: string
  date: string
  kind: 'manual' | 'opening' | 'dividend' | 'salary'
  reference: string | null
  description: string
  journal_lines: Array<{ account_code: string; debit: number; credit: number; description: string | null; sort_order: number }>
}

export default async function JournalsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Journals"
      description="Opening balances and adjustments. Everything else in the ledger comes from invoices, expenses and the bank feed."
      tabs={<BooksTabs active="/books/journals" />}
    />
  )

  let accounts
  try {
    accounts = await listLedgerAccounts(supabase as unknown as SupabaseClient)
  } catch (err) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={err instanceof Error ? err.message : undefined} />
      </div>
    )
  }
  const names = new Map(accounts.map((a) => [a.code, a.name]))
  const { yearEnd, booksStart } = await loadYearEnd(supabase as unknown as SupabaseClient)
  const { data } = await supabase
    .from('journals')
    .select('id, date, kind, reference, description, journal_lines(account_code, debit, credit, description, sort_order)')
    .order('date', { ascending: false })
    .limit(500)
  const journals = (data ?? []) as JournalRow[]
  const hasOpening = journals.some((j) => j.kind === 'opening')
  const defaultDate = booksStart ?? financialYear(londonToday(), yearEnd).start

  return (
    <div className="space-y-6">
      {header}
      <JournalForm accounts={accounts} defaultDate={defaultDate} hasOpening={hasOpening} />

      {journals.length === 0 ? (
        <p className="text-sm text-[color:var(--text-3)]">No journals yet.</p>
      ) : (
        journals.map((j) => {
          const lines = [...j.journal_lines].sort((a, b) => a.sort_order - b.sort_order)
          const total = lines.reduce((s, l) => s + Number(l.debit), 0)
          return (
            <div key={j.id} id={j.id} className="os-card overflow-x-auto p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                <div>
                  <p className="text-base font-semibold text-[color:var(--text)]">
                    {j.description}
                    {j.kind === 'opening' ? <span className="ml-2 rounded-pill bg-[var(--accent-dim)] px-2 py-0.5 text-xs text-[color:var(--accent-strong)]">Opening</span> : null}
                  </p>
                  <p className="text-xs text-[color:var(--text-3)]">
                    {dateFmt.format(new Date(`${j.date}T00:00:00Z`))}
                    {j.reference ? `, ${j.reference}` : ''}, {formatMoney(total)}
                  </p>
                </div>
                {j.kind === 'dividend' ? (
                  <Link href="/books/directors" className="btn btn-ghost btn-sm">
                    Dividend
                  </Link>
                ) : (
                  <DeleteJournalButton id={j.id} />
                )}
              </div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Note</th>
                    <th className="text-right">Debit</th>
                    <th className="text-right">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      <td>
                        <Link href={`/books/accounts/${l.account_code}`} className="hover:text-[color:var(--accent-strong)]">
                          {l.account_code} {names.get(l.account_code) ?? ''}
                        </Link>
                      </td>
                      <td className="text-[color:var(--text-3)]">{l.description ?? ''}</td>
                      <td className="text-right tabular-nums">{Number(l.debit) ? formatMoney(Number(l.debit)) : ''}</td>
                      <td className="text-right tabular-nums">{Number(l.credit) ? formatMoney(Number(l.credit)) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        })
      )}
    </div>
  )
}
