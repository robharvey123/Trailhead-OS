// Stripe sync: the balance, its transactions and reconciliation. Server only,
// service role. Mirrors the PayPal sync: the upsert never writes review
// columns, so a re-sync cannot undo a decision made in the feed.

import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import { applyBankRules } from '@/lib/bank/bulk'
import { createAdminClient } from '@/lib/supabase/admin'
import { reconcileIncoming } from '@/lib/revolut/sync'
import { getStripe } from './client'
import { settleOpenStripeSessions, stripeClientCheckoutEnabled, stripeConfigured, stripeMode, stripeWebhookConfigured } from './checkout'
import { findPayoutPair, normaliseStripeTxn, paymentIntentOf, STRIPE_PROVIDER, stripeAccountId, type StripeBalanceTxn, type StripeBankRow } from './normalise'
import { fromMinor } from './offer'

const FIRST_SYNC_DAYS = 90
// Payouts and late fee adjustments land days after the payment: always look back a week.
const OVERLAP_DAYS = 7
const TRANSFERS_ACCOUNT = '1290'
const BANK_CHARGES = '6800'
const MAX_TXNS = 2000

export interface StripeSyncResult {
  accounts: number
  transactions: number
  checkoutPayments: number
  payoutsPaired: number
  matched: number
  suggested: number
}

async function listBalanceTransactions(from: Date): Promise<StripeBalanceTxn[]> {
  const stripe = getStripe()
  const out: StripeBalanceTxn[] = []
  for await (const txn of stripe.balanceTransactions.list({
    created: { gte: Math.floor(from.getTime() / 1000) },
    limit: 100,
    expand: ['data.source'],
  })) {
    out.push(txn as unknown as StripeBalanceTxn)
    if (out.length >= MAX_TXNS) break
  }
  return out
}

/**
 * Link feed lines to payments already taken through Stripe: the checkout on
 * the invoice page, or an older Stripe payment link. The PaymentIntent ties
 * them together. A charge with no payment on file is left for the matcher.
 */
async function linkCardPayments(admin: SupabaseClient, rows: StripeBankRow[]): Promise<number> {
  const charges = rows.filter((r) => r.direction === 'in' && r.type === 'card_payment')
  const byIntent = new Map<string, StripeBankRow>()
  for (const r of charges) {
    const pi = paymentIntentOf(r.raw)
    if (pi) byIntent.set(pi, r)
  }
  if (byIntent.size === 0) return 0

  const { data: payments } = await admin
    .from('invoice_payments')
    .select('id, invoice_id, bank_transaction_id, stripe_payment_intent_id')
    .in('stripe_payment_intent_id', [...byIntent.keys()])
  const { data: lines } = await admin
    .from('bank_transactions')
    .select('id, external_id, review_status')
    .eq('provider', STRIPE_PROVIDER)
    .in('external_id', charges.map((c) => c.external_id))
  const lineById = new Map(((lines ?? []) as Array<{ id: string; external_id: string; review_status: string }>).map((l) => [l.external_id, l]))

  let linked = 0
  for (const p of (payments ?? []) as Array<{ id: string; invoice_id: string; bank_transaction_id: string | null; stripe_payment_intent_id: string }>) {
    const row = byIntent.get(p.stripe_payment_intent_id)
    const line = row ? lineById.get(row.external_id) : undefined
    if (!line) continue
    if (!p.bank_transaction_id) {
      const { error } = await admin.from('invoice_payments').update({ bank_transaction_id: line.id }).eq('id', p.id)
      if (error && error.code !== '23505') throw new Error(`Failed to link Stripe payment: ${error.message}`)
    }
    if (line.review_status === 'new') {
      await admin
        .from('bank_transactions')
        .update({
          review_status: 'matched',
          invoice_id: p.invoice_id,
          suggested_invoice_id: null,
          review_note: 'Paid by card through Stripe.',
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', line.id)
      linked += 1
    }
  }
  return linked
}

/**
 * A payout shows twice: once in the Stripe feed (internal already) and once
 * in the bank that receives it (Revolut Business, or Tide for older payouts).
 * Explain the bank side to 1290 so the pair nets to nil instead of showing
 * as income.
 */
async function pairPayouts(admin: SupabaseClient, since: Date): Promise<number> {
  const { data: moves } = await admin
    .from('bank_transactions')
    .select('id, direction, amount, currency, occurred_at')
    .eq('provider', STRIPE_PROVIDER)
    .in('type', ['withdrawal', 'bank_deposit'])
    .gte('occurred_at', since.toISOString())
  if (!moves || moves.length === 0) return 0

  const from = new Date(since.getTime() - 86400000).toISOString()
  const { data: candidates } = await admin
    .from('bank_transactions')
    .select('id, direction, amount, currency, occurred_at, description, reference, merchant_name, review_status')
    .neq('provider', STRIPE_PROVIDER)
    .eq('internal', false)
    .gte('occurred_at', from)
  const all = ((candidates ?? []) as Array<{
    id: string
    direction: 'in' | 'out'
    amount: number
    currency: string
    occurred_at: string
    description: string | null
    reference: string | null
    merchant_name: string | null
    review_status: string
  }>).map((c) => ({ ...c, amount: Number(c.amount), text: `${c.description ?? ''} ${c.reference ?? ''} ${c.merchant_name ?? ''}` }))
  const open = all.filter((c) => c.review_status === 'new')
  const taken = new Set<string>()

  let paired = 0
  for (const move of moves as Array<{ id: string; direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string }>) {
    const id = findPayoutPair({ ...move, amount: Number(move.amount) }, open, taken)
    if (!id) continue
    taken.add(id)
    const { error } = await admin
      .from('bank_transactions')
      .update({
        review_status: 'explained',
        ledger_account_code: TRANSFERS_ACCOUNT,
        review_note: move.direction === 'out' ? 'Stripe payout.' : 'Returned to Stripe.',
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('review_status', 'new')
    if (!error) paired += 1
  }
  return paired
}

/** Stripe's own charges (Radar, billing, FX fees) go straight to bank charges. */
async function explainFees(admin: SupabaseClient): Promise<void> {
  await admin
    .from('bank_transactions')
    .update({ review_status: 'explained', ledger_account_code: BANK_CHARGES, review_note: 'Stripe fee.', reviewed_at: new Date().toISOString() })
    .eq('provider', STRIPE_PROVIDER)
    .eq('type', 'fee')
    .eq('review_status', 'new')
}

export async function syncStripe(opts: { days?: number } = {}): Promise<StripeSyncResult> {
  if (!stripeConfigured()) throw new Error('Stripe is not configured.')
  const admin = createAdminClient()
  const now = new Date()

  try {
    const { data: connection } = await admin
      .from('bank_connections')
      .select('last_synced_at')
      .eq('provider', STRIPE_PROVIDER)
      .maybeSingle<{ last_synced_at: string | null }>()
    const days =
      opts.days ??
      (connection?.last_synced_at
        ? Math.ceil((now.getTime() - new Date(connection.last_synced_at).getTime()) / 86400000) + OVERLAP_DAYS
        : FIRST_SYNC_DAYS)
    const from = new Date(now.getTime() - Math.min(Math.max(days, 1), 730) * 86400000)

    // Test-mode activity never goes into Books.
    const live = stripeMode() === 'live'
    const rows = live ? (await listBalanceTransactions(from)).map(normaliseStripeTxn).filter((r): r is StripeBankRow => r !== null) : []

    // One bank account per currency, balance from Stripe (available + pending).
    const byCurrency = new Map<string, number>()
    if (live) {
      const balance = await getStripe().balance.retrieve()
      const add = (list: Stripe.Balance.Available[] | Stripe.Balance.Pending[] | undefined) => {
        for (const b of list ?? []) {
          const c = b.currency.toUpperCase()
          byCurrency.set(c, Math.round(((byCurrency.get(c) ?? 0) + fromMinor(b.amount)) * 100) / 100)
        }
      }
      add(balance.available)
      add(balance.pending)
      for (const r of rows) if (!byCurrency.has(r.currency)) byCurrency.set(r.currency, 0)
    }
    if (byCurrency.size > 0) {
      const { error } = await admin.from('bank_accounts').upsert(
        [...byCurrency.entries()].map(([currency, balance]) => ({
          provider: STRIPE_PROVIDER,
          external_id: stripeAccountId(currency),
          name: `Stripe ${currency}`,
          currency,
          balance,
          state: 'active',
          synced_at: now.toISOString(),
        })),
        { onConflict: 'provider,external_id' }
      )
      if (error) throw new Error(`Failed to store Stripe balances: ${error.message}`)
    }

    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await admin.from('bank_transactions').upsert(rows.slice(i, i + 200), { onConflict: 'provider,external_id,leg_id' })
      if (error) throw new Error(`Failed to store Stripe transactions: ${error.message}`)
    }

    // Checkouts the client abandoned mid-way, or whose webhook never came.
    await settleOpenStripeSessions().catch(() => 0)
    const checkoutPayments = live ? await linkCardPayments(admin, rows) : 0
    const payoutsPaired = live ? await pairPayouts(admin, from) : 0
    if (live) await explainFees(admin)
    // Anything else received: the shared matcher, by invoice number or amount.
    const { matched, suggested } = live ? await reconcileIncoming(admin) : { matched: 0, suggested: 0 }
    if (live) await applyBankRules(admin)

    await admin
      .from('bank_connections')
      .upsert({ provider: STRIPE_PROVIDER, last_synced_at: now.toISOString(), last_sync_error: null }, { onConflict: 'provider' })

    return { accounts: byCurrency.size, transactions: rows.length, checkoutPayments, payoutsPaired, matched, suggested }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed'
    await admin
      .from('bank_connections')
      .upsert({ provider: STRIPE_PROVIDER, last_sync_error: message.slice(0, 500) }, { onConflict: 'provider' })
    throw err
  }
}

export interface StripeStatus {
  configured: boolean
  mode: 'live' | 'test' | null
  webhookConfigured: boolean
  clientCheckoutEnabled: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
}

export async function getStripeStatus(): Promise<StripeStatus> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('bank_connections')
    .select('last_synced_at, last_sync_error')
    .eq('provider', STRIPE_PROVIDER)
    .maybeSingle<{ last_synced_at: string | null; last_sync_error: string | null }>()
  return {
    configured: stripeConfigured(),
    mode: stripeMode(),
    webhookConfigured: stripeWebhookConfigured(),
    clientCheckoutEnabled: await stripeClientCheckoutEnabled().catch(() => false),
    lastSyncedAt: data?.last_synced_at ?? null,
    lastSyncError: data?.last_sync_error ?? null,
  }
}
