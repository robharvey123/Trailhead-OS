import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import PageHeader from '@/components/ui/PageHeader'
import ReceiptsClient from '@/components/os/ReceiptsClient'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { listExpenseAccountOptions } from '@/lib/books/expense-accounts-db'
import { getOwnerToken } from '@/lib/google/mailbox'
import { receiptsAddress } from '@/lib/receipts/email'
import { RECEIPT_SELECT, mapReceipt, scoredCandidates } from '@/lib/receipts/service'
import type { Receipt, ReceiptCandidateView } from '@/lib/receipts/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Receipts' }

const TABS = [
  { value: 'review', label: 'To review', statuses: ['processing', 'unmatched', 'suggested', 'failed'] },
  { value: 'matched', label: 'Matched', statuses: ['matched'] },
  { value: 'dismissed', label: 'Dismissed', statuses: ['dismissed'] },
  { value: 'all', label: 'All', statuses: null },
] as const

type LineRow = {
  id: string
  amount: number
  currency: string
  merchant_name: string | null
  description: string | null
  reference: string | null
  occurred_at: string
  receipt_path: string | null
  review_status: string
}

function lineLabel(l: Pick<LineRow, 'merchant_name' | 'description' | 'reference'>): string {
  return l.merchant_name ?? l.description ?? l.reference ?? 'Card payment'
}

export default async function ReceiptsPage({ searchParams }: { searchParams?: Promise<{ tab?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  // Receipts and the bank feed are owner/admin only: seats never see them.
  if (!roleIsAdmin(profile?.role)) redirect('/expenses')

  const resolved = searchParams ? await searchParams : undefined
  const tab = TABS.find((t) => t.value === resolved?.tab) ?? TABS[0]

  let query = supabase.from('receipts').select(RECEIPT_SELECT).order('created_at', { ascending: false }).limit(200)
  if (tab.statuses) query = query.in('status', [...tab.statuses])
  const { data, error } = await query
  const migrationMissing = Boolean(error)
  const receipts: Receipt[] = ((data ?? []) as Array<Record<string, unknown>>).map(mapReceipt)

  const { count: reviewCount } = migrationMissing
    ? { count: 0 }
    : await supabase.from('receipts').select('id', { count: 'exact', head: true }).in('status', ['processing', 'unmatched', 'suggested', 'failed'])
  const monthStart = `${new Date().toISOString().slice(0, 7)}-01T00:00:00Z`
  const { count: autoCount } = migrationMissing
    ? { count: 0 }
    : await supabase.from('receipts').select('id', { count: 'exact', head: true }).eq('matched_by', 'auto').gte('matched_at', monthStart)

  // Candidate bank lines for each receipt waiting on a decision.
  const db = createAdminClient() as unknown as SupabaseClient
  const waiting = receipts.filter((r) => (r.status === 'suggested' || r.status === 'unmatched') && r.total != null).slice(0, 40)
  const scored = await Promise.all(waiting.map(async (r) => [r.id, await scoredCandidates(db, r).catch(() => [])] as const))
  const lineIds = new Set<string>()
  for (const [, cs] of scored) for (const c of cs) lineIds.add(c.id)
  for (const r of receipts) if (r.bank_transaction_id) lineIds.add(r.bank_transaction_id)
  const lines = new Map<string, LineRow>()
  if (lineIds.size > 0) {
    const { data: rows } = await supabase
      .from('bank_transactions')
      .select('id, amount, currency, merchant_name, description, reference, occurred_at, receipt_path, review_status')
      .in('id', [...lineIds])
    for (const l of (rows ?? []) as LineRow[]) lines.set(l.id, { ...l, amount: Number(l.amount) })
  }
  const candidates: Record<string, ReceiptCandidateView[]> = {}
  for (const [id, cs] of scored) {
    candidates[id] = cs
      .map((c) => {
        const l = lines.get(c.id)
        if (!l) return null
        return { id: c.id, score: c.score, reason: c.reason, date: l.occurred_at.slice(0, 10), label: lineLabel(l), amount: l.amount, currency: l.currency, has_receipt: Boolean(l.receipt_path) }
      })
      .filter((c): c is ReceiptCandidateView => c != null)
  }
  const matchedLines: Record<string, { label: string; date: string; amount: number; currency: string; review_status: string }> = {}
  for (const r of receipts) {
    const l = r.bank_transaction_id ? lines.get(r.bank_transaction_id) : null
    if (l) matchedLines[r.id] = { label: lineLabel(l), date: l.occurred_at.slice(0, 10), amount: l.amount, currency: l.currency, review_status: l.review_status }
  }

  const [accounts, owner, emailState] = await Promise.all([
    listExpenseAccountOptions(supabase as unknown as SupabaseClient),
    getOwnerToken().catch(() => null),
    db
      .from('bank_connections')
      .select('last_synced_at, last_sync_error')
      .eq('provider', 'receipts_email')
      .maybeSingle<{ last_synced_at: string | null; last_sync_error: string | null }>()
      .then((r) => r.data),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Receipts"
        description="Photograph a receipt or email it in. Claude reads the supplier, date, total and VAT, finds the bank payment and attaches it. Anything it is not sure about waits here."
        actions={
          <>
            <Link href="/expenses/bank" className="btn btn-ghost">
              Bank feed
            </Link>
            <Link href="/expenses" className="btn btn-ghost">
              Back to expenses
            </Link>
          </>
        }
      />

      {migrationMissing ? (
        <div className="os-card p-5 text-sm text-[color:var(--text-2)]">
          The receipts table is not set up yet. Run <code>20261208160000_receipt_inbox.sql</code> in the Supabase SQL editor, then reload.
        </div>
      ) : (
        <ReceiptsClient
          tab={tab.value}
          tabs={TABS.map((t) => ({ value: t.value, label: t.label }))}
          receipts={receipts}
          candidates={candidates}
          matchedLines={matchedLines}
          accounts={accounts}
          address={receiptsAddress(owner?.email)}
          googleConnected={Boolean(owner)}
          emailCheckedAt={emailState?.last_synced_at ?? null}
          emailError={emailState?.last_sync_error ?? null}
          reviewCount={reviewCount ?? 0}
          autoCount={autoCount ?? 0}
        />
      )}
    </div>
  )
}
