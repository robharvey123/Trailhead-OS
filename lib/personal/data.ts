import type { SupabaseClient } from '@supabase/supabase-js'
import type { AccountKind, AccountRow, TransactionRow } from './core'

// Reads for the Personal pages, through the signed-in owner's client so RLS
// (is_owner()) applies. A missing table means the SQL has not been run yet.

export interface ConnectionView {
  id: string
  kind: 'bank' | 'exchange' | 'wallet' | 'manual'
  provider: string
  label: string
  status: 'pending' | 'active' | 'expired' | 'error' | 'revoked'
  bank_name: string | null
  bank_country: string | null
  consent_expires_at: string | null
  address: string | null
  last_synced_at: string | null
  last_error: string | null
  created_at: string
}

export const MISSING_TABLE = /relation .* does not exist|Could not find the table|schema cache/i

export async function loadPersonal(supabase: SupabaseClient): Promise<{ ready: boolean; connections: ConnectionView[]; accounts: AccountRow[] }> {
  const [c, a] = await Promise.all([
    supabase.from('personal_connections').select('id, kind, provider, label, status, bank_name, bank_country, consent_expires_at, address, last_synced_at, last_error, created_at').order('created_at'),
    supabase.from('personal_accounts').select('id, connection_id, name, kind, asset, quantity, price_gbp, value_gbp, is_liability, include_in_net_worth, manual, balance_at').order('name'),
  ])
  if ((c.error && MISSING_TABLE.test(c.error.message)) || (a.error && MISSING_TABLE.test(a.error.message))) return { ready: false, connections: [], accounts: [] }
  const accounts = ((a.data ?? []) as (Omit<AccountRow, 'quantity' | 'price_gbp' | 'value_gbp'> & { quantity: unknown; price_gbp: unknown; value_gbp: unknown })[]).map((r) => ({
    ...r,
    kind: r.kind as AccountKind,
    quantity: Number(r.quantity ?? 0),
    price_gbp: r.price_gbp == null ? null : Number(r.price_gbp),
    value_gbp: r.value_gbp == null ? null : Number(r.value_gbp),
  }))
  return { ready: true, connections: (c.data ?? []) as ConnectionView[], accounts }
}

export const TX_SELECT = 'id, account_id, booked_on, amount, currency, description, counterparty, pending, category, is_transfer, dla_status, dla_reason'

export function toTransactions(rows: unknown[] | null): TransactionRow[] {
  return ((rows ?? []) as (TransactionRow & { amount: unknown })[]).map((r) => ({ ...r, amount: Number(r.amount) }))
}

export const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const gbp0 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 })

/** Quantity of a coin, trimmed: 0.12345678 BTC, 1,204.5 SOL. */
export function formatQuantity(q: number, asset: string): string {
  const digits = Math.abs(q) >= 1000 ? 2 : Math.abs(q) >= 1 ? 4 : 8
  return `${q.toLocaleString('en-GB', { maximumFractionDigits: digits })} ${asset}`
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}
