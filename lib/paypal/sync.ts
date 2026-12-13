// PayPal sync: balances, the transaction feed and reconciliation. Server only,
// service role. Mirrors the Revolut sync: the upsert never writes review
// columns, so a re-sync cannot undo a decision made in the feed.

import type { SupabaseClient } from '@supabase/supabase-js'
import { applyBankRules } from '@/lib/bank/bulk'
import { createAdminClient } from '@/lib/supabase/admin'
import { reconcileIncoming } from '@/lib/revolut/sync'
import { roundMoney } from '@/lib/types'
import { paypalCheckoutEnabled, settleOpenOrders, settlePayPalOrder } from './checkout'
import { isReportingNotEnabled, listBalances, listTransactions, paypalConfigured, paypalIsSandbox } from './client'
import { findTransferPair, normalisePayPalTransaction, PAYPAL_PROVIDER, paypalAccountId, type PayPalBankRow } from './normalise'

const FIRST_SYNC_DAYS = 90
// Transaction Search lags up to three hours behind, and pending payments
// settle days later: always look back a week past the last sync.
const OVERLAP_DAYS = 7
const TRANSFERS_ACCOUNT = '1290'
const BANK_CHARGES = '6800'

export interface PayPalSyncResult {
  accounts: number
  transactions: number
  checkoutPayments: number
  transfersPaired: number
  matched: number
  suggested: number
  /** Set while PayPal has not switched Transaction search on: checkout still works, the feed waits. */
  waiting?: 'transaction_search'
}

/** Link feed lines to payments already taken through PayPal checkout. */
async function linkCheckoutPayments(admin: SupabaseClient, rows: PayPalBankRow[]): Promise<number> {
  const incoming = rows.filter((r) => r.direction === 'in' && r.state === 'completed' && !r.internal)
  if (incoming.length === 0) return 0
  const ids = incoming.map((r) => r.external_id)
  const { data: orders } = await admin.from('paypal_orders').select('order_id, capture_id, status').in('capture_id', ids)
  const { data: lines } = await admin
    .from('bank_transactions')
    .select('id, external_id, review_status')
    .eq('provider', PAYPAL_PROVIDER)
    .in('external_id', ids)
  const lineByCapture = new Map(((lines ?? []) as Array<{ id: string; external_id: string; review_status: string }>).map((l) => [l.external_id, l]))

  let linked = 0
  for (const order of (orders ?? []) as Array<{ order_id: string; capture_id: string; status: string }>) {
    const line = lineByCapture.get(order.capture_id)
    if (!line) continue
    // Records the payment if the return page and webhook both missed it.
    if (order.status !== 'COMPLETED') await settlePayPalOrder(order.order_id).catch(() => null)
    const { data: payment } = await admin
      .from('invoice_payments')
      .select('id, invoice_id, bank_transaction_id')
      .eq('paypal_capture_id', order.capture_id)
      .maybeSingle<{ id: string; invoice_id: string; bank_transaction_id: string | null }>()
    if (!payment) continue
    if (!payment.bank_transaction_id) {
      const { error } = await admin.from('invoice_payments').update({ bank_transaction_id: line.id }).eq('id', payment.id)
      if (error && error.code !== '23505') throw new Error(`Failed to link PayPal payment: ${error.message}`)
    }
    if (line.review_status === 'new') {
      await admin
        .from('bank_transactions')
        .update({
          review_status: 'matched',
          invoice_id: payment.invoice_id,
          suggested_invoice_id: null,
          review_note: 'Paid through PayPal checkout.',
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', line.id)
      linked += 1
    }
  }
  return linked
}

/**
 * Money moved between PayPal and the bank shows twice: once in each feed. The
 * PayPal side is internal already. Explain the bank side to 1290 so the pair
 * nets to nil instead of showing as income or a cost.
 */
async function pairBankTransfers(admin: SupabaseClient, since: Date): Promise<number> {
  const { data: moves } = await admin
    .from('bank_transactions')
    .select('id, direction, amount, currency, occurred_at')
    .eq('provider', PAYPAL_PROVIDER)
    .in('type', ['withdrawal', 'bank_deposit'])
    .neq('state', 'reverted')
    .neq('state', 'declined')
    .gte('occurred_at', since.toISOString())
  if (!moves || moves.length === 0) return 0

  const from = new Date(since.getTime() - 86400000).toISOString()
  const { data: candidates } = await admin
    .from('bank_transactions')
    .select('id, direction, amount, currency, occurred_at, description, reference, merchant_name, review_status')
    .neq('provider', PAYPAL_PROVIDER)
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
  // A bank line already explained to 1290 is taken; anything else reviewed is left alone.
  const open = all.filter((c) => c.review_status === 'new')
  const taken = new Set<string>()

  let paired = 0
  for (const move of moves as Array<{ id: string; direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string }>) {
    const id = findTransferPair({ ...move, amount: Number(move.amount) }, open, taken)
    if (!id) continue
    taken.add(id)
    const { error } = await admin
      .from('bank_transactions')
      .update({
        review_status: 'explained',
        ledger_account_code: TRANSFERS_ACCOUNT,
        review_note: move.direction === 'out' ? 'Transfer from PayPal.' : 'Transfer to PayPal.',
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('review_status', 'new')
    if (!error) paired += 1
  }
  return paired
}

/** Standalone PayPal fees (chargeback fees and the like) go straight to bank charges. */
async function explainFees(admin: SupabaseClient): Promise<void> {
  await admin
    .from('bank_transactions')
    .update({ review_status: 'explained', ledger_account_code: BANK_CHARGES, review_note: 'PayPal fee.', reviewed_at: new Date().toISOString() })
    .eq('provider', PAYPAL_PROVIDER)
    .eq('type', 'fee')
    .eq('review_status', 'new')
}

export async function syncPayPal(opts: { days?: number } = {}): Promise<PayPalSyncResult> {
  if (!paypalConfigured()) throw new Error('PayPal is not configured.')
  const admin = createAdminClient()
  const now = new Date()

  try {
    const { data: connection } = await admin
      .from('bank_connections')
      .select('last_synced_at')
      .eq('provider', PAYPAL_PROVIDER)
      .maybeSingle<{ last_synced_at: string | null }>()
    const days =
      opts.days ??
      (connection?.last_synced_at
        ? Math.ceil((now.getTime() - new Date(connection.last_synced_at).getTime()) / 86400000) + OVERLAP_DAYS
        : FIRST_SYNC_DAYS)
    // Transaction Search keeps three years.
    const from = new Date(now.getTime() - Math.min(Math.max(days, 1), 1095) * 86400000)

    const rows = (await listTransactions(from, now)).map(normalisePayPalTransaction).filter((r): r is PayPalBankRow => r !== null)

    // One bank account per currency. Every currency seen gets one, so no line
    // falls to the unknown bank account; balances come from PayPal.
    const balances = await listBalances()
    const byCurrency = new Map<string, number>()
    for (const b of balances) {
      const currency = (b.currency ?? b.total_balance?.currency_code ?? '').toUpperCase()
      if (currency) byCurrency.set(currency, roundMoney(Number(b.total_balance?.value ?? 0)))
    }
    for (const r of rows) if (!byCurrency.has(r.currency)) byCurrency.set(r.currency, 0)
    if (byCurrency.size > 0) {
      const { error } = await admin.from('bank_accounts').upsert(
        [...byCurrency.entries()].map(([currency, balance]) => ({
          provider: PAYPAL_PROVIDER,
          external_id: paypalAccountId(currency),
          name: `PayPal ${currency}`,
          currency,
          balance,
          state: 'active',
          synced_at: now.toISOString(),
        })),
        { onConflict: 'provider,external_id' }
      )
      if (error) throw new Error(`Failed to store PayPal balances: ${error.message}`)
    }

    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await admin.from('bank_transactions').upsert(rows.slice(i, i + 200), { onConflict: 'provider,external_id,leg_id' })
      if (error) throw new Error(`Failed to store PayPal transactions: ${error.message}`)
    }

    // Checkouts the client abandoned mid-way, or whose webhook never came.
    await settleOpenOrders().catch(() => 0)
    const checkoutPayments = await linkCheckoutPayments(admin, rows)
    const transfersPaired = await pairBankTransfers(admin, from)
    await explainFees(admin)
    // Anything else received: the shared matcher, by invoice number or amount.
    const { matched, suggested } = await reconcileIncoming(admin)
    await applyBankRules(admin)

    await admin
      .from('bank_connections')
      .upsert({ provider: PAYPAL_PROVIDER, last_synced_at: now.toISOString(), last_sync_error: null }, { onConflict: 'provider' })

    return { accounts: byCurrency.size, transactions: rows.length, checkoutPayments, transfersPaired, matched, suggested }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed'
    await admin
      .from('bank_connections')
      .upsert({ provider: PAYPAL_PROVIDER, last_sync_error: message.slice(0, 500) }, { onConflict: 'provider' })
    // Waiting on PayPal to switch Transaction search on is not a failure: keep
    // settling checkouts, show the note in Settings, and don't raise an alert.
    if (isReportingNotEnabled(err)) {
      const checkoutPayments = await settleOpenOrders().catch(() => 0)
      return { accounts: 0, transactions: 0, checkoutPayments, transfersPaired: 0, matched: 0, suggested: 0, waiting: 'transaction_search' }
    }
    throw err
  }
}

export interface PayPalStatus {
  configured: boolean
  sandbox: boolean
  webhookConfigured: boolean
  checkoutEnabled: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
}

export async function getPayPalStatus(): Promise<PayPalStatus> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('bank_connections')
    .select('last_synced_at, last_sync_error')
    .eq('provider', PAYPAL_PROVIDER)
    .maybeSingle<{ last_synced_at: string | null; last_sync_error: string | null }>()
  return {
    configured: paypalConfigured(),
    sandbox: paypalIsSandbox(),
    webhookConfigured: Boolean(process.env.PAYPAL_WEBHOOK_ID),
    checkoutEnabled: await paypalCheckoutEnabled(),
    lastSyncedAt: data?.last_synced_at ?? null,
    lastSyncError: data?.last_sync_error ?? null,
  }
}
