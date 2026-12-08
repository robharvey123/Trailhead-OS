import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import PageHeader from '@/components/ui/PageHeader'
import BankFeedClient from '@/components/os/BankFeedClient'
import BankGroupsClient from '@/components/os/BankGroupsClient'
import BankImportButton from '@/components/os/BankImportButton'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { listBankRules } from '@/lib/bank/bulk'
import { listBankTransactions } from '@/lib/db/bank'
import { NOT_FOR_EXPLAINING } from '@/lib/books/explain'
import { expenseAccountOptions } from '@/lib/books/expense-accounts'
import { loadBillOptions } from '@/lib/books/bills-data'
import { londonToday } from '@/lib/books/data'
import { listLedgerAccounts } from '@/lib/books/ledger-data'
import { revolutConfigured } from '@/lib/revolut/client'
import { loadOpenInvoices } from '@/lib/revolut/sync'
import { createClient } from '@/lib/supabase/server'
import type { BankReviewStatus } from '@/lib/types'

export const metadata = { title: 'Bank feed' }

const TABS: Array<{ value: BankReviewStatus | 'all'; label: string }> = [
  { value: 'new', label: 'To review' },
  { value: 'matched', label: 'Matched to invoices' },
  { value: 'expensed', label: 'Expenses' },
  { value: 'explained', label: 'Explained' },
  { value: 'ignored', label: 'Dismissed' },
  { value: 'all', label: 'All' },
]

export default async function BankFeedPage({ searchParams }: { searchParams?: Promise<{ tab?: string; view?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/expenses')

  const resolved = searchParams ? await searchParams : undefined
  const tab = TABS.find((t) => t.value === resolved?.tab)?.value ?? 'new'

  const grouped = tab === 'new' && resolved?.view === 'groups'

  const [transactions, openInvoices, rules, ledgerAccounts, billOptions] = await Promise.all([
    listBankTransactions(supabase as unknown as SupabaseClient, { status: tab, limit: grouped ? 2000 : 500 }).catch(() => []),
    loadOpenInvoices(supabase as unknown as SupabaseClient).catch(() => []),
    grouped ? listBankRules(supabase as unknown as SupabaseClient) : Promise.resolve([]),
    // Empty until the ledger migration is run, which hides the explain controls.
    listLedgerAccounts(supabase as unknown as SupabaseClient).catch(() => []),
    // Empty until the bills migration is run.
    loadBillOptions(supabase as unknown as SupabaseClient, londonToday()).catch(() => ({ open: [], labels: {} })),
  ])
  const explainAccounts = ledgerAccounts
    .filter((a) => !a.archived && !a.bankAccountId && !NOT_FOR_EXPLAINING.has(a.code))
    .map((a) => ({ code: a.code, name: a.name }))
  const expenseAccounts = expenseAccountOptions(ledgerAccounts)

  // Invoice numbers for rows already matched (they may no longer be open).
  const matchedIds = [...new Set(transactions.map((t) => t.invoice_id).filter((id): id is string => Boolean(id)))]
  const invoiceNumbers: Record<string, string> = {}
  if (matchedIds.length > 0) {
    const { data } = await supabase.from('invoices').select('id, invoice_number').in('id', matchedIds)
    for (const row of (data ?? []) as Array<{ id: string; invoice_number: string }>) invoiceNumbers[row.id] = row.invoice_number
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Bank feed"
        description="Revolut transactions, plus statements imported from other banks. Money in is matched to invoices. Money out waits here until you add it as an expense or dismiss it."
        actions={
          <>
            <BankImportButton />
            <Link href="/expenses/receipts" className="btn btn-ghost">
              Receipts
            </Link>
            <Link href="/expenses/bank/reconcile" className="btn btn-ghost">
              Reconciliation
            </Link>
            <Link href="/expenses/payments" className="btn btn-ghost">
              Payments
            </Link>
            <Link href="/expenses" className="btn btn-ghost">
              Back to expenses
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.value}
            href={t.value === 'new' ? '/expenses/bank' : `/expenses/bank?tab=${t.value}`}
            className={`rounded-pill border px-4 py-2 text-sm transition ${
              tab === t.value
                ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === 'new' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[color:var(--text-3)]">View</span>
          {[
            { href: '/expenses/bank', label: 'Line by line', active: !grouped },
            { href: '/expenses/bank?view=groups', label: 'Grouped by merchant', active: grouped },
          ].map((v) => (
            <Link
              key={v.href}
              href={v.href}
              className={`rounded-pill border px-3 py-1.5 transition ${
                v.active
                  ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                  : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
              }`}
            >
              {v.label}
            </Link>
          ))}
          {grouped ? <span className="text-[color:var(--text-3)]">Tick merchants, pick an account, and code them in one go.</span> : null}
        </div>
      ) : null}

      {grouped ? (
        <BankGroupsClient transactions={transactions} rules={rules} explainAccounts={explainAccounts} expenseAccounts={expenseAccounts} />
      ) : (
        <BankFeedClient
          transactions={transactions}
          openInvoices={openInvoices}
          invoiceNumbers={invoiceNumbers}
          configured={revolutConfigured()}
          explainAccounts={explainAccounts}
          expenseAccounts={expenseAccounts}
          openBills={billOptions.open}
          billLabels={billOptions.labels}
        />
      )}
    </div>
  )
}
