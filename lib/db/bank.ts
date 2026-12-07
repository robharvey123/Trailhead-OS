// Read side of the bank feed. RLS limits these tables to owner/admin, so every
// reader here returns empty for any other seat.

import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney, type BankAccount, type BankReviewStatus, type BankTransaction, type CashPosition } from '@/lib/types'

const TX_SELECT =
  'id, provider, external_id, type, state, direction, amount, fee, currency, bill_amount, bill_currency, description, reference, merchant_name, internal, occurred_at, completed_at, review_status, suggested_category, suggested_account_code, suggested_invoice_id, invoice_id, expense_id, review_note'

// States that never moved money.
const DEAD_STATES = ['declined', 'failed', 'reverted']

function mapTx(row: BankTransaction): BankTransaction {
  return { ...row, amount: Number(row.amount), fee: Number(row.fee), bill_amount: row.bill_amount == null ? null : Number(row.bill_amount) }
}

export async function listBankTransactions(
  supabase: SupabaseClient,
  filter: { status: BankReviewStatus | 'all'; limit?: number }
): Promise<BankTransaction[]> {
  let query = supabase
    .from('bank_transactions')
    .select(TX_SELECT)
    .eq('internal', false)
    .not('state', 'in', `(${DEAD_STATES.join(',')})`)
    .order('occurred_at', { ascending: false })
    .limit(filter.limit ?? 200)
  if (filter.status !== 'all') query = query.eq('review_status', filter.status)
  const { data, error } = await query
  if (error) throw new Error(error.message || 'Failed to load bank transactions')
  const rows = ((data ?? []) as BankTransaction[]).map(mapTx)

  // Receipt details live in columns added by a later migration. Read them apart
  // so the feed still loads if that migration has not been run.
  if (rows.length > 0) {
    const { data: extra } = await supabase
      .from('bank_transactions')
      .select('id, receipt_path, revolut_category, tax_rate_percent')
      .in('id', rows.map((r) => r.id))
    const byId = new Map(
      ((extra ?? []) as Array<{ id: string; receipt_path: string | null; revolut_category: string | null; tax_rate_percent: number | null }>).map((e) => [e.id, e])
    )
    for (const row of rows) {
      const e = byId.get(row.id)
      row.has_receipt = Boolean(e?.receipt_path)
      row.revolut_category = e?.revolut_category ?? null
      row.tax_rate_percent = e?.tax_rate_percent == null ? null : Number(e.tax_rate_percent)
    }
    // The ledger account comes with the ledger migration: allowed to fail too.
    if (rows.some((r) => r.review_status === 'explained')) {
      const { data: coded } = await supabase
        .from('bank_transactions')
        .select('id, ledger_account_code')
        .in('id', rows.filter((r) => r.review_status === 'explained').map((r) => r.id))
      const codes = new Map(((coded ?? []) as Array<{ id: string; ledger_account_code: string | null }>).map((c) => [c.id, c.ledger_account_code]))
      for (const row of rows) if (codes.has(row.id)) row.ledger_account_code = codes.get(row.id) ?? null
      // Bill payments come with the bills migration: allowed to fail.
      const { data: billed } = await supabase
        .from('bank_transactions')
        .select('id, bill_id')
        .in('id', rows.filter((r) => r.review_status === 'explained').map((r) => r.id))
        .not('bill_id', 'is', null)
      const bills = new Map(((billed ?? []) as Array<{ id: string; bill_id: string }>).map((b) => [b.id, b.bill_id]))
      for (const row of rows) if (bills.has(row.id)) row.bill_id = bills.get(row.id) ?? null
    }
  }
  return rows
}

/** Balances per account plus completed money in and out over the last 30 days, per currency. */
export async function getCashPosition(supabase: SupabaseClient): Promise<CashPosition | null> {
  const { data: accounts, error } = await supabase
    .from('bank_accounts')
    .select('id, provider, external_id, name, currency, balance, state, synced_at')
    .order('currency', { ascending: true })
  if (error || !accounts || accounts.length === 0) return null

  const live = (accounts as BankAccount[]).filter((a) => a.state !== 'inactive')
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const { data: txs } = await supabase
    .from('bank_transactions')
    .select('direction, amount, currency')
    .eq('internal', false)
    .eq('state', 'completed')
    .gte('occurred_at', since)
    .limit(5000)

  const flows = new Map<string, { currency: string; in: number; out: number }>()
  for (const a of live) if (!flows.has(a.currency)) flows.set(a.currency, { currency: a.currency, in: 0, out: 0 })
  for (const t of (txs ?? []) as Array<{ direction: 'in' | 'out'; amount: number; currency: string }>) {
    const f = flows.get(t.currency) ?? { currency: t.currency, in: 0, out: 0 }
    f[t.direction] = roundMoney(f[t.direction] + Number(t.amount))
    flows.set(t.currency, f)
  }

  const { count } = await supabase
    .from('bank_transactions')
    .select('id', { count: 'exact', head: true })
    .eq('internal', false)
    .eq('review_status', 'new')
    .not('state', 'in', `(${DEAD_STATES.join(',')})`)

  // GBP first, then EUR, then the rest alphabetically.
  const rank = (c: string) => (c === 'GBP' ? 0 : c === 'EUR' ? 1 : 2)
  const byCurrency = (a: { currency: string }, b: { currency: string }) =>
    rank(a.currency) - rank(b.currency) || a.currency.localeCompare(b.currency)

  return {
    accounts: live
      .map((a) => ({ currency: a.currency, balance: Number(a.balance), name: a.name }))
      .filter((a) => a.balance !== 0 || a.currency === 'GBP' || a.currency === 'EUR')
      .sort(byCurrency),
    flows: [...flows.values()].filter((f) => f.in > 0 || f.out > 0 || f.currency === 'GBP' || f.currency === 'EUR').sort(byCurrency),
    syncedAt: live.reduce<string | null>((max, a) => (!max || a.synced_at > max ? a.synced_at : max), null),
    toReview: count ?? 0,
  }
}
