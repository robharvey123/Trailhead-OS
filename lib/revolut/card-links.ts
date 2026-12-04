// Pay-by-card links for invoices and quotes, backed by Revolut Merchant orders.
// Server only. Ledger and link-state writes use the service role, like the
// Stripe webhook; callers authorise the user first.

import { createAdminClient } from '@/lib/supabase/admin'
import { decryptToken, encryptToken, tokenEncryptionReady } from '@/lib/crypto/tokens'
import { invoiceTotal, listPayments, recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { calculateTotals, roundMoney, type CardPaymentLink, type Invoice, type LineItem } from '@/lib/types'
import { cancelOrder, createMerchantWebhook, createOrder, deleteMerchantWebhook, getOrder, merchantConfigured } from '@/lib/revolut/merchant'

const PROVIDER = 'revolut_merchant'
const LINK_SELECT = 'id, entity_type, entity_id, order_id, checkout_url, amount, currency, description, state, paid_at, created_at'
// Orders in these states can still be paid.
const OPEN_STATES = ['pending', 'processing', 'authorised']

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.trailheadholdings.uk').replace(/\/$/, '')
}

function mapLink(row: CardPaymentLink): CardPaymentLink {
  return { ...row, amount: Number(row.amount) }
}

export async function listCardLinks(entityType: 'invoice' | 'quote', entityId: string): Promise<CardPaymentLink[]> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('card_payment_links')
    .select(LINK_SELECT)
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .order('created_at', { ascending: false })
    .limit(10)
  // The table may not exist until the migration is run: treat as no links.
  if (error) return []
  return ((data ?? []) as CardPaymentLink[]).map(mapLink)
}

/** The link a client can still pay, if any. Used by the invoice email. */
export async function activeCardLink(entityType: 'invoice' | 'quote', entityId: string): Promise<CardPaymentLink | null> {
  const links = await listCardLinks(entityType, entityId)
  return links.find((l) => OPEN_STATES.includes(l.state)) ?? null
}

/**
 * Create a card link. For an invoice the amount is always the outstanding
 * balance; for a quote it is the amount given (a deposit) or the quote total.
 * An open link for the same amount is reused; open links for another amount
 * are cancelled so a client cannot pay a stale figure.
 */
export async function createCardLink(input: {
  entityType: 'invoice' | 'quote'
  entityId: string
  amount?: number
  /** Null when the client starts checkout from the invoice page. */
  userId: string | null
  /** Where Revolut sends the payer afterwards. Defaults to /paid. */
  redirectUrl?: string
}): Promise<CardPaymentLink> {
  const admin = createAdminClient()
  let amount: number
  let currency: string
  let description: string
  let reference: string
  let email: string | null = null

  if (input.entityType === 'invoice') {
    const { data: invoice, error } = await admin
      .from('invoices')
      .select('id, invoice_number, status, currency, line_items, vat_rate, contacts(email)')
      .eq('id', input.entityId)
      .is('deleted_at', null)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!invoice) throw new Error('Invoice not found')
    const inv = invoice as unknown as Pick<Invoice, 'id' | 'invoice_number' | 'status' | 'currency' | 'line_items' | 'vat_rate'> & {
      contacts: { email: string | null } | { email: string | null }[] | null
    }
    if (inv.status === 'cancelled') throw new Error(`Invoice ${inv.invoice_number} is cancelled`)
    const payments = await listPayments(inv.id, admin)
    amount = roundMoney(invoiceTotal(inv) - payments.reduce((sum, p) => sum + p.amount, 0))
    if (amount <= 0) throw new Error('This invoice has nothing left to pay')
    currency = inv.currency ?? 'GBP'
    description = `Invoice ${inv.invoice_number}`
    reference = inv.invoice_number
    const contact = Array.isArray(inv.contacts) ? inv.contacts[0] : inv.contacts
    email = contact?.email ?? null
  } else {
    const { data: quote, error } = await admin
      .from('quotes')
      .select('id, quote_number, line_items, vat_rate, contacts(email)')
      .eq('id', input.entityId)
      .is('deleted_at', null)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!quote) throw new Error('Quote not found')
    const q = quote as unknown as {
      quote_number: string
      line_items: LineItem[]
      vat_rate: number
      contacts: { email: string | null } | { email: string | null }[] | null
    }
    const total = roundMoney(calculateTotals(q.line_items ?? [], Number(q.vat_rate ?? 0)).total)
    amount = roundMoney(input.amount ?? total)
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero')
    if (amount > total + 0.005) throw new Error('The amount is more than the quote total')
    currency = 'GBP'
    description = amount < total - 0.005 ? `Quote ${q.quote_number} deposit` : `Quote ${q.quote_number}`
    reference = q.quote_number
    const contact = Array.isArray(q.contacts) ? q.contacts[0] : q.contacts
    email = contact?.email ?? null
  }

  const existing = await listCardLinks(input.entityType, input.entityId)
  const open = existing.filter((l) => OPEN_STATES.includes(l.state))
  const same = open.find((l) => l.state === 'pending' && Math.abs(l.amount - amount) < 0.005 && l.currency === currency)
  if (same) return same
  for (const stale of open.filter((l) => l.state === 'pending')) {
    await cancelOrder(stale.order_id).catch(() => undefined)
    await admin.from('card_payment_links').update({ state: 'cancelled' }).eq('id', stale.id)
  }

  const path = input.entityType === 'invoice' ? 'invoicing' : 'quotes'
  const order = await createOrder({
    amount,
    currency,
    description,
    reference,
    email,
    redirectUrl: input.redirectUrl ?? `${appUrl()}/paid`,
  })
  if (!order.checkout_url) throw new Error('Revolut did not return a checkout link')

  const { data, error } = await admin
    .from('card_payment_links')
    .insert({
      entity_type: input.entityType,
      entity_id: input.entityId,
      order_id: order.id,
      checkout_url: order.checkout_url,
      amount,
      currency,
      description,
      state: (order.state ?? 'pending').toLowerCase(),
      created_by: input.userId,
    })
    .select(LINK_SELECT)
    .single()
  if (error) throw new Error(`Link created at Revolut but not saved (${path}): ${error.message}`)
  return mapLink(data as CardPaymentLink)
}

/**
 * Re-read an order from Revolut and write its state back. A completed order on
 * an invoice records one ledger payment. Safe to call any number of times: the
 * webhook, the "Check status" button and replays all land here.
 */
export async function settleOrder(orderId: string): Promise<CardPaymentLink | null> {
  const admin = createAdminClient()
  const { data: row } = await admin.from('card_payment_links').select(LINK_SELECT).eq('order_id', orderId).maybeSingle()
  if (!row) return null
  const link = mapLink(row as CardPaymentLink)

  // The webhook body is never trusted: the order is read back from the API.
  const order = await getOrder(orderId)
  const state = (order.state ?? link.state).toLowerCase()
  const completed = state === 'completed'
  const paidAt = completed ? link.paid_at ?? order.updated_at ?? new Date().toISOString() : null

  if (state !== link.state || (completed && !link.paid_at)) {
    await admin.from('card_payment_links').update({ state, paid_at: paidAt }).eq('id', link.id)
  }

  if (completed && link.entity_type === 'invoice') {
    const { data: invoice } = await admin
      .from('invoices')
      .select('id, invoice_number, status')
      .eq('id', link.entity_id)
      .maybeSingle<{ id: string; invoice_number: string; status: string }>()
    if (invoice) {
      const { error } = await admin.from('invoice_payments').insert({
        invoice_id: invoice.id,
        paid_on: (paidAt ?? new Date().toISOString()).slice(0, 10),
        amount: link.amount,
        currency: link.currency,
        method: 'card',
        reference: orderId,
        notes: 'Paid by card through Revolut.',
        card_payment_link_id: link.id,
      })
      // 23505: this order already has its payment.
      if (error && error.code !== '23505') throw new Error(`Failed to record card payment: ${error.message}`)
      const next = await recalcInvoicePaymentState(invoice.id, admin)
      if (!error && invoice.status !== 'paid' && next.status === 'paid') {
        await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
      }
    }
  }
  return { ...link, state, paid_at: paidAt }
}

// ── Webhook registration and secret ────────────────────────────────────────

export async function getMerchantWebhookSecret(): Promise<string | null> {
  if (process.env.REVOLUT_MERCHANT_WEBHOOK_SECRET) return process.env.REVOLUT_MERCHANT_WEBHOOK_SECRET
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

export async function registerMerchantWebhook(): Promise<{ id: string; url: string }> {
  if (!tokenEncryptionReady()) {
    throw new Error('APP_ENCRYPTION_KEY is not set, so the webhook signing secret cannot be stored safely.')
  }
  const admin = createAdminClient()
  const url = `${appUrl()}/api/webhooks/revolut/merchant`
  const { data: existing } = await admin
    .from('bank_connections')
    .select('webhook_id')
    .eq('provider', PROVIDER)
    .maybeSingle<{ webhook_id: string | null }>()
  if (existing?.webhook_id) await deleteMerchantWebhook(existing.webhook_id).catch(() => undefined)

  const webhook = await createMerchantWebhook(url)
  if (!webhook.signing_secret) throw new Error('Revolut did not return a signing secret for the webhook.')
  const { error } = await admin.from('bank_connections').upsert(
    { provider: PROVIDER, webhook_id: webhook.id, webhook_url: url, webhook_secret_encrypted: encryptToken(webhook.signing_secret) },
    { onConflict: 'provider' }
  )
  if (error) throw new Error(`Webhook created but not stored: ${error.message}`)
  return { id: webhook.id, url }
}

export async function merchantWebhookRegistered(): Promise<boolean> {
  if (process.env.REVOLUT_MERCHANT_WEBHOOK_SECRET) return true
  const admin = createAdminClient()
  const { data } = await admin.from('bank_connections').select('webhook_id').eq('provider', PROVIDER).maybeSingle<{ webhook_id: string | null }>()
  return Boolean(data?.webhook_id)
}

// ── Offering card payment to clients ────────────────────────────────────────
// Card money settles through the merchant account, which can hold it for a
// while. Bank transfers land straight in the account, so card is a switch:
// a default in Settings plus a per-invoice override.

/** Card is offered when the merchant key is set and the invoice's own choice, or else the default, says so. */
export function resolveCardOffer(input: { configured: boolean; defaultOn: boolean; override: boolean | null | undefined }): boolean {
  if (!input.configured) return false
  return input.override ?? input.defaultOn
}

/** The Settings default. On until someone turns it off, and on if the column is not there yet. */
export async function cardPaymentsDefault(): Promise<boolean> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('bank_connections')
    .select('card_payments_enabled')
    .eq('provider', PROVIDER)
    .maybeSingle<{ card_payments_enabled: boolean | null }>()
  if (error || !data) return true
  return data.card_payments_enabled !== false
}

export async function setCardPaymentsDefault(enabled: boolean): Promise<void> {
  const admin = createAdminClient()
  const { error } = await admin
    .from('bank_connections')
    .upsert({ provider: PROVIDER, card_payments_enabled: enabled }, { onConflict: 'provider' })
  if (error) throw new Error(`Could not save the card payment setting: ${error.message}. Run the card payment switch migration in Supabase.`)
}

/** An invoice's own choice: true, false, or null to follow the default. Null if the column is not there yet. */
export async function invoiceCardOverride(invoiceId: string): Promise<boolean | null> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('invoices')
    .select('card_payment_override')
    .eq('id', invoiceId)
    .maybeSingle<{ card_payment_override: boolean | null }>()
  if (error || !data) return null
  return data.card_payment_override ?? null
}

export async function setInvoiceCardOverride(invoiceId: string, override: boolean | null): Promise<void> {
  const admin = createAdminClient()
  const { error } = await admin.from('invoices').update({ card_payment_override: override }).eq('id', invoiceId)
  if (error) throw new Error(`Could not save the card payment choice: ${error.message}. Run the card payment switch migration in Supabase.`)
}

/** Whether the client invoice page should offer "Pay by card" for this invoice. */
export async function cardOfferedForInvoice(invoiceId: string): Promise<boolean> {
  if (!merchantConfigured()) return false
  const [defaultOn, override] = await Promise.all([cardPaymentsDefault(), invoiceCardOverride(invoiceId)])
  return resolveCardOffer({ configured: true, defaultOn, override })
}
