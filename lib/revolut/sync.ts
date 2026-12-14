// Revolut sync: accounts and balances, the transaction feed, and matching
// money received to open invoices. Server only, service role.

import { applyBankRules } from '@/lib/bank/bulk'
import { refreshOpenSupplierPayments } from './payments'
import { syncRevolutReceipts } from './receipts'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { decryptToken, encryptToken, tokenEncryptionReady } from '@/lib/crypto/tokens'
import { invoiceTotal, listPayments, recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { roundMoney, type Invoice } from '@/lib/types'
import { createWebhook, deleteWebhook, listAccounts, listTransactions, revolutConfigured } from '@/lib/revolut/client'
import { matchIncomingPayment, type OpenInvoice } from '@/lib/revolut/match'
import { normaliseTransaction } from '@/lib/revolut/normalise'

const PROVIDER = 'revolut'
const FIRST_SYNC_DAYS = 90
const OVERLAP_DAYS = 3
const MATCH_WINDOW_DAYS = 60

export interface SyncResult {
  accounts: number
  transactions: number
  matched: number
  suggested: number
  /** Receipts downloaded from Revolut in this sync. */
  receipts: number
  receiptsNote: string | null
}

type InvoiceRow = Pick<Invoice, 'id' | 'invoice_number' | 'status' | 'currency' | 'line_items' | 'vat_rate'>

export interface BankTxForMatch {
  id: string
  amount: number
  currency: string
  reference: string | null
  description: string | null
  occurred_at: string
  completed_at: string | null
}

/** Open invoices with their outstanding balance, for matching. */
export async function loadOpenInvoices(admin: SupabaseClient): Promise<OpenInvoice[]> {
  const { data, error } = await admin
    .from('invoices')
    .select('id, invoice_number, status, currency, line_items, vat_rate')
    .in('status', ['sent', 'overdue', 'part_paid'])
    .is('deleted_at', null)
  if (error) throw new Error(`Failed to load open invoices: ${error.message}`)
  const open: OpenInvoice[] = []
  for (const invoice of (data ?? []) as InvoiceRow[]) {
    const payments = await listPayments(invoice.id, admin)
    const balance = roundMoney(invoiceTotal(invoice) - payments.reduce((sum, p) => sum + p.amount, 0))
    if (balance > 0.005) {
      open.push({ id: invoice.id, invoice_number: invoice.invoice_number, currency: invoice.currency ?? 'GBP', balance })
    }
  }
  return open
}

/**
 * Record a bank transaction as a ledger payment on an invoice and re-derive
 * the invoice state. invoice_payments.bank_transaction_id is unique, so a
 * replay or a double click records exactly one payment.
 */
export async function recordBankPayment(
  admin: SupabaseClient,
  tx: BankTxForMatch,
  invoice: { id: string; invoice_number: string },
  note: string,
  method: 'bank_transfer' | 'paypal' | 'stripe' = 'bank_transfer'
): Promise<void> {
  const { data: before } = await admin.from('invoices').select('status').eq('id', invoice.id).maybeSingle<{ status: string }>()
  const paidOn = (tx.completed_at ?? tx.occurred_at).slice(0, 10)
  const { error } = await admin.from('invoice_payments').insert({
    invoice_id: invoice.id,
    paid_on: paidOn,
    amount: roundMoney(tx.amount),
    currency: tx.currency,
    method,
    reference: tx.reference ?? tx.description,
    notes: note,
    bank_transaction_id: tx.id,
  })
  // 23505: this transaction already has its payment. Carry on and make sure the
  // feed row points at the invoice.
  if (error && error.code !== '23505') throw new Error(`Failed to record payment for ${invoice.invoice_number}: ${error.message}`)
  if (error) {
    // The existing payment must be on this invoice, or the feed row would
    // claim an invoice the ledger never paid.
    const { data: existing } = await admin
      .from('invoice_payments')
      .select('invoice_id, invoices(invoice_number)')
      .eq('bank_transaction_id', tx.id)
      .maybeSingle<{ invoice_id: string; invoices: { invoice_number: string } | null }>()
    if (existing && existing.invoice_id !== invoice.id) {
      throw new Error(
        `This bank line already settles a payment on ${existing.invoices?.invoice_number ?? 'another invoice'}. Delete that payment first.`
      )
    }
  }

  const state = await recalcInvoicePaymentState(invoice.id, admin)
  await admin
    .from('bank_transactions')
    .update({
      review_status: 'matched',
      invoice_id: invoice.id,
      suggested_invoice_id: null,
      review_note: note,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', tx.id)

  if (!error && before?.status !== 'paid' && state.status === 'paid') {
    await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
  }
}

/** Match completed, unreviewed money in against open invoices. */
export async function reconcileIncoming(admin: SupabaseClient): Promise<{ matched: number; suggested: number }> {
  const since = new Date(Date.now() - MATCH_WINDOW_DAYS * 86400000).toISOString()
  const { data, error } = await admin
    .from('bank_transactions')
    .select('id, provider, amount, currency, reference, description, occurred_at, completed_at, suggested_invoice_id')
    .eq('direction', 'in')
    .eq('state', 'completed')
    .eq('internal', false)
    .eq('review_status', 'new')
    .gte('occurred_at', since)
    .order('occurred_at', { ascending: true })
  if (error) throw new Error(`Failed to load unmatched payments: ${error.message}`)
  const rows = (data ?? []) as Array<BankTxForMatch & { provider: string | null; suggested_invoice_id: string | null }>
  if (rows.length === 0) return { matched: 0, suggested: 0 }

  let open = await loadOpenInvoices(admin)
  let matched = 0
  let suggested = 0
  for (const row of rows) {
    const tx = { ...row, amount: Number(row.amount) }
    const result = matchIncomingPayment(
      { amount: tx.amount, currency: tx.currency, text: `${tx.reference ?? ''} ${tx.description ?? ''}` },
      open
    )
    if (result.kind === 'auto') {
      const paypal = row.provider === 'paypal'
      const stripe = row.provider === 'stripe'
      await recordBankPayment(
        admin,
        tx,
        result.invoice,
        `Matched automatically from ${paypal ? 'PayPal' : stripe ? 'Stripe' : row.provider === 'revolut' || !row.provider ? 'Revolut' : 'the bank feed'}. ${result.reason}.`,
        paypal ? 'paypal' : stripe ? 'stripe' : 'bank_transfer'
      )
      matched += 1
      // Balances moved: reload so the next payment sees the new state.
      open = await loadOpenInvoices(admin)
    } else {
      const suggestion = result.kind === 'suggest' ? result.invoice.id : null
      if (suggestion) suggested += 1
      if (suggestion !== row.suggested_invoice_id) {
        await admin
          .from('bank_transactions')
          .update({ suggested_invoice_id: suggestion, review_note: result.reason })
          .eq('id', row.id)
      }
    }
  }
  return { matched, suggested }
}

/**
 * Pull accounts and transactions from Revolut, then reconcile. The window
 * starts a few days before the last successful sync so late state changes
 * (pending to completed) are picked up; the upsert never touches review columns.
 */
export async function syncRevolut(opts: { days?: number } = {}): Promise<SyncResult> {
  if (!revolutConfigured()) throw new Error('Revolut is not configured.')
  const admin = createAdminClient()
  const now = new Date()

  try {
    const { data: connection } = await admin
      .from('bank_connections')
      .select('last_synced_at')
      .eq('provider', PROVIDER)
      .maybeSingle<{ last_synced_at: string | null }>()

    const days =
      opts.days ??
      (connection?.last_synced_at
        ? Math.ceil((now.getTime() - new Date(connection.last_synced_at).getTime()) / 86400000) + OVERLAP_DAYS
        : FIRST_SYNC_DAYS)
    const from = new Date(now.getTime() - Math.min(Math.max(days, 1), 365) * 86400000)

    const accounts = await listAccounts()
    if (accounts.length > 0) {
      const { error } = await admin.from('bank_accounts').upsert(
        accounts.map((a) => ({
          provider: PROVIDER,
          external_id: a.id,
          name: a.name ?? null,
          currency: a.currency.toUpperCase(),
          balance: roundMoney(a.balance),
          state: a.state ?? null,
          is_public: a.public ?? null,
          synced_at: now.toISOString(),
        })),
        { onConflict: 'provider,external_id' }
      )
      if (error) throw new Error(`Failed to store accounts: ${error.message}`)
    }

    const rows = (await listTransactions(from, now)).flatMap(normaliseTransaction)
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await admin
        .from('bank_transactions')
        .upsert(rows.slice(i, i + 200), { onConflict: 'provider,external_id,leg_id' })
      if (error) throw new Error(`Failed to store transactions: ${error.message}`)
    }

    const { matched, suggested } = await reconcileIncoming(admin)

    // Saved rules code the lines they recognise. Never fails the sync.
    await applyBankRules(admin)

    // Pick up approvals made in the Revolut app. Never fails the sync.
    await refreshOpenSupplierPayments().catch(() => 0)

    // Receipts, categories and tax rates entered in the Revolut app. Never fails the sync.
    // Looks back at least 30 days: a receipt is often photographed well after the payment.
    const receiptsFrom = new Date(Math.min(from.getTime(), now.getTime() - 30 * 86400000))
    const receipts = await syncRevolutReceipts(admin, receiptsFrom, now).catch(() => ({ expenses: 0, receipts: 0, note: null }))

    await admin
      .from('bank_connections')
      .upsert({ provider: PROVIDER, last_synced_at: now.toISOString(), last_sync_error: null }, { onConflict: 'provider' })
    // Separate write: the column only exists once the receipts migration has run.
    await admin.from('bank_connections').update({ last_receipts_note: receipts.note }).eq('provider', PROVIDER)

    return {
      accounts: accounts.length,
      transactions: rows.length,
      matched,
      suggested,
      receipts: receipts.receipts,
      receiptsNote: receipts.note,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed'
    await admin
      .from('bank_connections')
      .upsert({ provider: PROVIDER, last_sync_error: message.slice(0, 500) }, { onConflict: 'provider' })
    throw err
  }
}

// ── Webhook registration and secret ────────────────────────────────────────

/** REVOLUT_WEBHOOK_SECRET wins; otherwise the secret stored when the webhook was registered here. */
export async function getWebhookSecret(): Promise<string | null> {
  if (process.env.REVOLUT_WEBHOOK_SECRET) return process.env.REVOLUT_WEBHOOK_SECRET
  const admin = createAdminClient()
  const { data } = await admin
    .from('bank_connections')
    .select('webhook_secret_encrypted')
    .eq('provider', PROVIDER)
    .maybeSingle<{ webhook_secret_encrypted: string | null }>()
  if (!data?.webhook_secret_encrypted || !tokenEncryptionReady()) return null
  try {
    return decryptToken(data.webhook_secret_encrypted)
  } catch {
    return null
  }
}

/** Register (or replace) the Revolut webhook that points at this app. */
export async function registerWebhook(appUrl: string): Promise<{ id: string; url: string }> {
  if (!tokenEncryptionReady()) {
    throw new Error('APP_ENCRYPTION_KEY is not set, so the webhook signing secret cannot be stored safely.')
  }
  const admin = createAdminClient()
  const url = `${appUrl.replace(/\/$/, '')}/api/webhooks/revolut`

  const { data: existing } = await admin
    .from('bank_connections')
    .select('webhook_id')
    .eq('provider', PROVIDER)
    .maybeSingle<{ webhook_id: string | null }>()
  if (existing?.webhook_id) {
    // Best effort: an already-deleted webhook must not block a fresh one.
    await deleteWebhook(existing.webhook_id).catch(() => undefined)
  }

  const webhook = await createWebhook(url)
  if (!webhook.signing_secret) throw new Error('Revolut did not return a signing secret for the webhook.')
  const { error } = await admin.from('bank_connections').upsert(
    {
      provider: PROVIDER,
      webhook_id: webhook.id,
      webhook_url: webhook.url ?? url,
      webhook_secret_encrypted: encryptToken(webhook.signing_secret),
    },
    { onConflict: 'provider' }
  )
  if (error) throw new Error(`Webhook created but not stored: ${error.message}`)
  return { id: webhook.id, url }
}

export interface RevolutStatus {
  configured: boolean
  webhookRegistered: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
  receiptsNote: string | null
}

export async function getRevolutStatus(): Promise<RevolutStatus> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('bank_connections')
    .select('webhook_id, last_synced_at, last_sync_error')
    .eq('provider', PROVIDER)
    .maybeSingle<{ webhook_id: string | null; last_synced_at: string | null; last_sync_error: string | null }>()
  // Column from a later migration: read apart so status works without it.
  const { data: extra } = await admin
    .from('bank_connections')
    .select('last_receipts_note')
    .eq('provider', PROVIDER)
    .maybeSingle<{ last_receipts_note: string | null }>()
  const receiptsNote = extra?.last_receipts_note ?? null
  return {
    configured: revolutConfigured(),
    webhookRegistered: Boolean(data?.webhook_id) || Boolean(process.env.REVOLUT_WEBHOOK_SECRET),
    lastSyncedAt: data?.last_synced_at ?? null,
    lastSyncError: data?.last_sync_error ?? null,
    receiptsNote,
  }
}
