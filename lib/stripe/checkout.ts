// Stripe card checkout for client invoices. Server only, service role.
//
// The client presses "Pay by card" on /pay/<token>; we create a Stripe
// Checkout session for the live balance and send them to Stripe, which offers
// card, Apple Pay and Google Pay. Stripe sends them back to /pay/<token> with
// the session id, and the page settles it straight away. The webhook and the
// hourly sync do the same if the client closes the tab first. Every path ends
// in settleStripeSession, which records one ledger payment per PaymentIntent.

import type Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { invoiceTotal, listPayments, recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { cardPaymentsDefault, invoiceCardOverride } from '@/lib/revolut/card-links'
import { merchantConfigured } from '@/lib/revolut/merchant'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { roundMoney, type Invoice } from '@/lib/types'
import { getStripe } from './client'
import { STRIPE_PROVIDER } from './normalise'
import { fromMinor, resolveCardProvider, stripeModeFromKey, stripeSupportsCurrency, toMinor, type CardProvider } from './offer'

export { stripeSupportsCurrency, resolveCardProvider, type CardProvider }

// ── Set up and switches ────────────────────────────────────────────────────

export function stripeMode(): 'live' | 'test' | null {
  return stripeModeFromKey(process.env.STRIPE_SECRET_KEY)
}

export function stripeConfigured(): boolean {
  return stripeMode() !== null
}

export function stripeWebhookConfigured(): boolean {
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET)
}

/** The client switch: Stripe card checkout for clients once live keys are in. Off if the migration has not been run. */
export async function stripeClientCheckoutEnabled(): Promise<boolean> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('bank_connections')
    .select('checkout_enabled')
    .eq('provider', STRIPE_PROVIDER)
    .maybeSingle<{ checkout_enabled: boolean | null }>()
  if (error || !data) return false
  return data.checkout_enabled === true
}

export async function setStripeClientCheckoutEnabled(enabled: boolean): Promise<void> {
  const admin = createAdminClient()
  const { error } = await admin
    .from('bank_connections')
    .upsert({ provider: STRIPE_PROVIDER, checkout_enabled: enabled }, { onConflict: 'provider' })
  if (error) throw new Error(`Could not save the Stripe setting: ${error.message}. Run the Stripe migration in Supabase.`)
}

/** Whether any card processor is set up, for the Card choice on the invoice form and Settings. */
export function anyCardProcessorConfigured(): boolean {
  return stripeConfigured() || merchantConfigured()
}

/**
 * Which card processor this invoice offers this viewer, or null for no card.
 * The Card choice on the invoice, else the Settings default, decides whether
 * card is offered at all; this decides who takes it.
 */
export async function cardProviderForInvoice(
  invoice: Pick<Invoice, 'id' | 'currency'> & { card_payment_override?: boolean | null },
  viewerSignedIn: boolean
): Promise<CardProvider | null> {
  const mode = stripeMode()
  const revolut = merchantConfigured()
  if (!mode && !revolut) return null
  const [defaultOn, override, clientSwitch] = await Promise.all([
    cardPaymentsDefault().catch(() => true),
    invoice.card_payment_override !== undefined ? Promise.resolve(invoice.card_payment_override) : invoiceCardOverride(invoice.id).catch(() => null),
    mode === 'live' ? stripeClientCheckoutEnabled().catch(() => false) : Promise.resolve(false),
  ])
  return resolveCardProvider({
    cardWanted: override ?? defaultOn,
    currency: invoice.currency ?? 'GBP',
    viewerSignedIn,
    stripeMode: mode,
    stripeClientSwitch: clientSwitch,
    revolutConfigured: revolut,
  })
}

// ── Checkout sessions ──────────────────────────────────────────────────────

interface CheckoutRow {
  id: string
  invoice_id: string
  session_id: string
  amount: number
  currency: string
  status: string
  checkout_url: string | null
  live: boolean
  payment_intent_id: string | null
  invoice_payment_id: string | null
  expires_at: string | null
  created_at: string
}

const CHECKOUT_SELECT = 'id, invoice_id, session_id, amount, currency, status, checkout_url, live, payment_intent_id, invoice_payment_id, expires_at, created_at'

/**
 * Start (or reuse) a Stripe Checkout session for the invoice's outstanding
 * balance and return where to send the client. The amount always comes from
 * the ledger, never the request.
 */
export async function startStripeCheckout(input: {
  invoiceId: string
  brandName: string
  successUrl: string
  cancelUrl: string
  customerEmail?: string | null
}): Promise<{ url: string; amount: number; currency: string }> {
  const admin = createAdminClient()
  const { data: invoice, error } = await admin
    .from('invoices')
    .select('id, invoice_number, status, currency, line_items, vat_rate')
    .eq('id', input.invoiceId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!invoice) throw new Error('Invoice not found')
  const inv = invoice as Pick<Invoice, 'id' | 'invoice_number' | 'status' | 'currency' | 'line_items' | 'vat_rate'>
  if (inv.status === 'cancelled' || inv.status === 'draft') throw new Error(`Invoice ${inv.invoice_number} cannot be paid online`)
  const payments = await listPayments(inv.id, admin)
  const amount = roundMoney(invoiceTotal(inv) - payments.reduce((sum, p) => sum + p.amount, 0))
  if (amount <= 0.005) throw new Error('This invoice has nothing left to pay')
  const currency = (inv.currency ?? 'GBP').toUpperCase()
  if (!stripeSupportsCurrency(currency)) throw new Error(`Stripe card payment does not take ${currency}`)
  const live = stripeMode() === 'live'

  // Reuse an open session for the same amount and mode that has a while left to run.
  const { data: recent } = await admin
    .from('stripe_checkouts')
    .select(CHECKOUT_SELECT)
    .eq('invoice_id', inv.id)
    .eq('status', 'open')
    .gte('expires_at', new Date(Date.now() + 15 * 60000).toISOString())
    .order('created_at', { ascending: false })
    .limit(5)
  const same = ((recent ?? []) as CheckoutRow[]).find(
    (c) => Math.abs(Number(c.amount) - amount) < 0.005 && c.currency === currency && c.live === live && c.checkout_url
  )
  if (same?.checkout_url) return { url: same.checkout_url, amount, currency }

  const stripe = getStripe()
  const { count } = await admin.from('stripe_checkouts').select('id', { count: 'exact', head: true }).eq('invoice_id', inv.id)
  const attempt = (count ?? 0) + 1
  const metadata = { invoice_id: inv.id, invoice_number: inv.invoice_number, source: 'trailhead_os_invoice' }
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      // Leaving payment_method_types out lets Stripe show card, Apple Pay and
      // Google Pay (and anything else switched on in the dashboard).
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: currency.toLowerCase(),
            unit_amount: toMinor(amount),
            product_data: { name: `Invoice ${inv.invoice_number}`, description: input.brandName },
          },
        },
      ],
      customer_email: input.customerEmail || undefined,
      customer_creation: 'if_required',
      client_reference_id: inv.id,
      metadata,
      payment_intent_data: {
        description: `Invoice ${inv.invoice_number}`,
        metadata,
      },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      // Sessions last 24 hours by default; an invoice link can sit in an inbox for days, and a new one is made on demand.
      expires_at: Math.floor(Date.now() / 1000) + 23 * 3600,
    },
    { idempotencyKey: `invoice-${inv.id}-${attempt}-${toMinor(amount)}` }
  )
  if (!session.url) throw new Error('Stripe did not return a checkout link')

  const { error: insertError } = await admin.from('stripe_checkouts').insert({
    invoice_id: inv.id,
    session_id: session.id,
    amount,
    currency,
    status: 'open',
    checkout_url: session.url,
    live,
    customer_email: input.customerEmail ?? null,
    expires_at: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
  })
  if (insertError) throw new Error(`Stripe checkout created but not saved: ${insertError.message}`)
  await logInvoiceEvent(inv.id, 'stripe_checkout', { amount, currency, session_id: session.id, live })
  return { url: session.url, amount, currency }
}

export type StripeSettleResult = 'paid' | 'pending' | 'open' | 'expired' | 'unknown_session'

/**
 * Bring a session to its end state and record the payment. Safe to call any
 * number of times from the return page, the webhook and the sync:
 * invoice_payments.stripe_payment_intent_id is unique.
 */
export async function settleStripeSession(sessionId: string): Promise<StripeSettleResult> {
  const admin = createAdminClient()
  const { data: row } = await admin.from('stripe_checkouts').select(CHECKOUT_SELECT).eq('session_id', sessionId).maybeSingle<CheckoutRow>()
  if (!row) return 'unknown_session'

  // Never trust a webhook body or a query string: read the session from Stripe.
  const stripe = getStripe()
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ['payment_intent', 'payment_intent.latest_charge', 'payment_intent.latest_charge.balance_transaction'],
  })

  if (session.status === 'expired') {
    if (row.status !== 'expired') await admin.from('stripe_checkouts').update({ status: 'expired' }).eq('id', row.id)
    return 'expired'
  }
  const pi = session.payment_intent && typeof session.payment_intent !== 'string' ? session.payment_intent : null
  const piId = pi?.id ?? (typeof session.payment_intent === 'string' ? session.payment_intent : null)
  if (session.payment_status !== 'paid') {
    // Complete but unpaid: a delayed method (bank debit) still clearing.
    if (session.status === 'complete') {
      if (row.status !== 'pending') await admin.from('stripe_checkouts').update({ status: 'pending', payment_intent_id: piId }).eq('id', row.id)
      return 'pending'
    }
    return 'open'
  }

  const charge = pi?.latest_charge && typeof pi.latest_charge !== 'string' ? pi.latest_charge : null
  const bt = charge?.balance_transaction && typeof charge.balance_transaction !== 'string' ? (charge.balance_transaction as Stripe.BalanceTransaction) : null
  const paidAtUnix = charge?.created ?? pi?.created ?? session.created
  const amount = roundMoney(fromMinor(session.amount_total ?? toMinor(Number(row.amount))))
  const currency = (session.currency ?? row.currency).toUpperCase()
  const key = piId ?? `cs:${session.id}`

  const { data: invoice } = await admin
    .from('invoices')
    .select('id, invoice_number, status')
    .eq('id', row.invoice_id)
    .maybeSingle<{ id: string; invoice_number: string; status: string }>()
  if (!invoice) return 'unknown_session'

  const fee = bt ? fromMinor(bt.fee) : 0
  const feeCurrency = bt?.currency?.toUpperCase() ?? currency
  const paymentId = await recordStripePayment(admin, {
    invoiceId: invoice.id,
    paymentIntentId: key,
    paidOn: new Date(paidAtUnix * 1000).toISOString().slice(0, 10),
    amount,
    currency,
    note: `Paid by card through Stripe${row.live ? '' : ' (test mode)'}.${fee > 0 ? ` Stripe fee ${fee.toFixed(2)} ${feeCurrency}, booked to bank charges from the Stripe feed.` : ''}`,
  })

  const firstTime = row.status !== 'paid'
  await admin
    .from('stripe_checkouts')
    .update({
      status: 'paid',
      payment_intent_id: piId,
      paid_at: firstTime ? new Date(paidAtUnix * 1000).toISOString() : undefined,
      customer_email: session.customer_details?.email ?? undefined,
      invoice_payment_id: paymentId,
    })
    .eq('id', row.id)

  if (firstTime) {
    const next = await recalcInvoicePaymentState(invoice.id, admin)
    await logInvoiceEvent(invoice.id, 'paid', { provider: 'stripe', amount, currency, payment_intent: piId, live: row.live })
    if (invoice.status !== 'paid' && next.status === 'paid') await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
  }
  return 'paid'
}

/**
 * One ledger payment per PaymentIntent. If the Stripe feed got there first
 * (its line matched the invoice), that payment is reused and tagged rather
 * than a second one being added.
 */
async function recordStripePayment(
  admin: ReturnType<typeof createAdminClient>,
  input: { invoiceId: string; paymentIntentId: string; paidOn: string; amount: number; currency: string; note: string }
): Promise<string | null> {
  const { data: existing } = await admin
    .from('invoice_payments')
    .select('id')
    .eq('stripe_payment_intent_id', input.paymentIntentId)
    .maybeSingle<{ id: string }>()
  if (existing) return existing.id

  const { data, error } = await admin
    .from('invoice_payments')
    .insert({
      invoice_id: input.invoiceId,
      paid_on: input.paidOn,
      amount: input.amount,
      currency: input.currency,
      method: 'stripe',
      reference: input.paymentIntentId,
      notes: input.note,
      stripe_payment_intent_id: input.paymentIntentId,
    })
    .select('id')
    .single<{ id: string }>()
  if (error) {
    // 23505: a parallel call recorded it first.
    if (error.code === '23505') {
      const { data: again } = await admin.from('invoice_payments').select('id').eq('stripe_payment_intent_id', input.paymentIntentId).maybeSingle<{ id: string }>()
      return again?.id ?? null
    }
    throw new Error(`Failed to record Stripe payment: ${error.message}`)
  }
  return data.id
}

/** Sessions still open or clearing, for the sync to pick up when the client closed the tab and the webhook never came. */
export async function settleOpenStripeSessions(): Promise<number> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('stripe_checkouts')
    .select('session_id')
    .in('status', ['open', 'pending'])
    .gte('created_at', new Date(Date.now() - 5 * 86400000).toISOString())
    .limit(25)
  let paid = 0
  for (const row of (data ?? []) as Array<{ session_id: string }>) {
    const result = await settleStripeSession(row.session_id).catch(() => 'open' as const)
    if (result === 'paid') paid += 1
  }
  return paid
}

/** Is this session one of ours, on this invoice? */
export async function sessionBelongsToInvoice(sessionId: string, invoiceId: string): Promise<boolean> {
  const admin = createAdminClient()
  const { data } = await admin.from('stripe_checkouts').select('invoice_id').eq('session_id', sessionId).maybeSingle<{ invoice_id: string }>()
  return data?.invoice_id === invoiceId
}
