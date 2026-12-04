import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import PageHeader from '@/components/ui/PageHeader'
import BankFeedClient from '@/components/os/BankFeedClient'
import BankImportButton from '@/components/os/BankImportButton'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { listBankTransactions } from '@/lib/db/bank'
import { revolutConfigured } from '@/lib/revolut/client'
import { loadOpenInvoices } from '@/lib/revolut/sync'
import { createClient } from '@/lib/supabase/server'
import type { BankReviewStatus } from '@/lib/types'

export const metadata = { title: 'Bank feed' }

const TABS: Array<{ value: BankReviewStatus | 'all'; label: string }> = [
  { value: 'new', label: 'To review' },
  { value: 'matched', label: 'Matched to invoices' },
  { value: 'expensed', label: 'Expenses' },
  { value: 'ignored', label: 'Dismissed' },
  { value: 'all', label: 'All' },
]

export default async function BankFeedPage({ searchParams }: { searchParams?: Promise<{ tab?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/expenses')

  const resolved = searchParams ? await searchParams : undefined
  const tab = TABS.find((t) => t.value === resolved?.tab)?.value ?? 'new'

  const [transactions, openInvoices] = await Promise.all([
    listBankTransactions(supabase as unknown as SupabaseClient, { status: tab, limit: 500 }).catch(() => []),
    loadOpenInvoices(supabase as unknown as SupabaseClient).catch(() => []),
  ])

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

      <BankFeedClient
        transactions={transactions}
        openInvoices={openInvoices}
        invoiceNumbers={invoiceNumbers}
        configured={revolutConfigured()}
      />
    </div>
  )
}
