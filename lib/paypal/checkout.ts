// PayPal checkout for client invoices. Server only, service role.
//
// The client presses "Pay with PayPal or card" on /pay/<token>, we create an
// Orders v2 order for the live balance and send them to PayPal. PayPal sends
// them back to /api/pay/<token>/paypal/return, which captures the order. The
// webhook does the same if they close the tab first. Every path ends in
// settlePayPalOrder, which records one ledger payment per capture.

import { createAdminClient } from '@/lib/supabase/admin'
import { invoiceTotal, listPayments, recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { roundMoney, type Invoice } from '@/lib/types'
import {
  approveUrl,
  captureOrder,
  completedCapture,
  createOrder,
  getOrder,
  paypalConfigured,
  paypalIsSandbox,
  PayPalError,
  type PayPalOrder,
} from './client'
import { PAYPAL_PROVIDER } from './normalise'
import { paypalSupportsCurrency, resolvePayPalOffer } from './offer'

export { paypalSupportsCurrency, resolvePayPalOffer }

// ── The Settings switch ────────────────────────────────────────────────────

/** Off unless turned on in Settings. Off if the migration has not been run. */
export async function paypalCheckoutEnabled(): Promise<boolean> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('bank_connections')
    .select('checkout_enabled')
    .eq('provider', PAYPAL_PROVIDER)
    .maybeSingle<{ checkout_enabled: boolean | null }>()
  if (error || !data) return false
  return data.checkout_enabled === true
}

export async function setPayPalCheckoutEnabled(enabled: boolean): Promise<void> {
  const admin = createAdminClient()
  const { error } = await admin
    .from('bank_connections')
    .upsert({ provider: PAYPAL_PROVIDER, checkout_enabled: enabled }, { onConflict: 'provider' })
  if (error) throw new Error(`Could not save the PayPal setting: ${error.message}. Run the PayPal migration in Supabase.`)
}

export async function paypalOfferedForInvoice(currency: string, viewerSignedIn: boolean): Promise<boolean> {
  if (!paypalConfigured()) return false
  return resolvePayPalOffer({
    configured: true,
    enabled: await paypalCheckoutEnabled(),
    sandbox: paypalIsSandbox(),
    currency,
    viewerSignedIn,
  })
}

/** For the email and PDF copy, which clients read: live mode only. */
export async function paypalOfferedToClients(currency: string): Promise<boolean> {
  return paypalOfferedForInvoice(currency, false).catch(() => false)
}

// ── Orders ─────────────────────────────────────────────────────────────────

interface OrderRow {
  id: string
  invoice_id: string
  order_id: string
  amount: number
  currency: string
  status: string
  approve_url: string | null
  capture_id: string | null
  invoice_payment_id: string | null
  created_at: string
}

const ORDER_SELECT = 'id, invoice_id, order_id, amount, currency, status, approve_url, capture_id, invoice_payment_id, created_at'

/**
 * Start (or reuse) a PayPal order for the invoice's outstanding balance and
 * return where to send the payer. The amount always comes from the ledger.
 */
export async function startInvoiceCheckout(input: {
  invoiceId: string
  brandName: string
  returnUrl: string
  cancelUrl: string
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
  if (!paypalSupportsCurrency(currency)) throw new Error(`PayPal does not take ${currency}`)

  // Reuse an order for the same amount that has not been paid, within PayPal's
  // three hour approval window.
  const { data: recent } = await admin
    .from('paypal_orders')
    .select(ORDER_SELECT)
    .eq('invoice_id', inv.id)
    .in('status', ['CREATED', 'PAYER_ACTION_REQUIRED'])
    .gte('created_at', new Date(Date.now() - 2.5 * 3600000).toISOString())
    .order('created_at', { ascending: false })
    .limit(5)
  const same = ((recent ?? []) as OrderRow[]).find((o) => Math.abs(Number(o.amount) - amount) < 0.005 && o.currency === currency && o.approve_url)
  if (same?.approve_url) return { url: same.approve_url, amount, currency }

  const { count } = await admin.from('paypal_orders').select('id', { count: 'exact', head: true }).eq('invoice_id', inv.id)
  const attempt = (count ?? 0) + 1
  const order = await createOrder({
    amount,
    currency,
    description: `Invoice ${inv.invoice_number}`,
    // PayPal refuses a second payment with the same invoice_id, so each attempt gets a suffix.
    invoiceRef: `${inv.invoice_number}-${attempt}`,
    customId: inv.id,
    brandName: input.brandName,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    requestId: `invoice-${inv.id}-${attempt}`,
  })
  const url = approveUrl(order)
  if (!url) throw new Error('PayPal did not return a checkout link')

  const { error: insertError } = await admin.from('paypal_orders').insert({
    invoice_id: inv.id,
    order_id: order.id,
    amount,
    currency,
    status: order.status ?? 'CREATED',
    approve_url: url,
  })
  if (insertError) throw new Error(`PayPal order created but not saved: ${insertError.message}`)
  await logInvoiceEvent(inv.id, 'paypal_checkout', { amount, currency, order_id: order.id })
  return { url, amount, currency }
}

export type SettleResult = 'paid' | 'pending' | 'not_approved' | 'unknown_order' | 'failed'

/**
 * Bring an order to its end state and record the payment. Captures an
 * approved order. Safe to call any number of times from the return page, the
 * webhook and the sync: invoice_payments.paypal_capture_id is unique.
 */
export async function settlePayPalOrder(orderId: string): Promise<SettleResult> {
  const admin = createAdminClient()
  const { data: row } = await admin.from('paypal_orders').select(ORDER_SELECT).eq('order_id', orderId).maybeSingle<OrderRow>()
  if (!row) return 'unknown_order'

  // Never trust a webhook body or a query string: read the order from PayPal.
  let order: PayPalOrder
  try {
    order = await getOrder(orderId)
  } catch (err) {
    // PayPal forgets orders that were never approved.
    if (err instanceof PayPalError && err.status === 404) {
      await admin.from('paypal_orders').update({ status: 'EXPIRED' }).eq('id', row.id)
      return 'not_approved'
    }
    throw err
  }
  if (order.status === 'APPROVED') {
    try {
      order = await captureOrder(orderId)
    } catch (err) {
      // Captured already by a parallel call: read it again.
      if (err instanceof PayPalError && err.issue === 'ORDER_ALREADY_CAPTURED') order = await getOrder(orderId)
      else if (err instanceof PayPalError && (err.issue === 'INSTRUMENT_DECLINED' || err.issue === 'PAYER_ACTION_REQUIRED')) {
        await admin.from('paypal_orders').update({ status: 'DECLINED' }).eq('id', row.id)
        return 'failed'
      } else throw err
    }
  }

  const capture = completedCapture(order)
  const anyCapture = order.purchase_units?.flatMap((u) => u.payments?.captures ?? [])[0]
  if (!capture) {
    const status = anyCapture?.status === 'PENDING' ? 'PENDING' : order.status
    if (status !== row.status) await admin.from('paypal_orders').update({ status, capture_id: anyCapture?.id ?? row.capture_id }).eq('id', row.id)
    if (anyCapture?.status === 'PENDING') return 'pending'
    if (anyCapture?.status === 'DECLINED' || anyCapture?.status === 'FAILED') return 'failed'
    return 'not_approved'
  }

  const paidAt = capture.create_time ?? capture.update_time ?? new Date().toISOString()
  const amount = roundMoney(Number(capture.amount?.value ?? row.amount))
  const currency = (capture.amount?.currency_code ?? row.currency).toUpperCase()

  const { data: invoice } = await admin
    .from('invoices')
    .select('id, invoice_number, status')
    .eq('id', row.invoice_id)
    .maybeSingle<{ id: string; invoice_number: string; status: string }>()
  if (!invoice) return 'unknown_order'

  const paymentId = await recordCapture(admin, {
    invoiceId: invoice.id,
    captureId: capture.id,
    paidOn: paidAt.slice(0, 10),
    amount,
    currency,
    fee: Number(capture.seller_receivable_breakdown?.paypal_fee?.value ?? 0),
  })

  await admin
    .from('paypal_orders')
    .update({
      status: 'COMPLETED',
      capture_id: capture.id,
      paid_at: row.status === 'COMPLETED' ? undefined : paidAt,
      payer_email: order.payer?.email_address ?? null,
      invoice_payment_id: paymentId,
    })
    .eq('id', row.id)

  if (row.status !== 'COMPLETED') {
    const next = await recalcInvoicePaymentState(invoice.id, admin)
    await logInvoiceEvent(invoice.id, 'paid', { provider: 'paypal', amount, currency, capture_id: capture.id })
    if (invoice.status !== 'paid' && next.status === 'paid') await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
  }
  return 'paid'
}

/**
 * One ledger payment per capture. If the bank feed got there first (its line
 * matched the invoice by reference), that payment is reused and tagged with
 * the capture rather than a second one being added.
 */
async function recordCapture(
  admin: ReturnType<typeof createAdminClient>,
  input: { invoiceId: string; captureId: string; paidOn: string; amount: number; currency: string; fee: number }
): Promise<string | null> {
  const { data: existing } = await admin
    .from('invoice_payments')
    .select('id')
    .eq('paypal_capture_id', input.captureId)
    .maybeSingle<{ id: string }>()
  if (existing) return existing.id

  const { data: line } = await admin
    .from('bank_transactions')
    .select('id')
    .eq('provider', PAYPAL_PROVIDER)
    .eq('external_id', input.captureId)
    .maybeSingle<{ id: string }>()
  if (line) {
    const { data: viaFeed } = await admin
      .from('invoice_payments')
      .select('id')
      .eq('bank_transaction_id', line.id)
      .maybeSingle<{ id: string }>()
    if (viaFeed) {
      await admin.from('invoice_payments').update({ paypal_capture_id: input.captureId, method: 'paypal' }).eq('id', viaFeed.id)
      return viaFeed.id
    }
  }

  const note = `Paid through PayPal.${input.fee > 0 ? ` PayPal fee ${input.fee.toFixed(2)} ${input.currency}, booked to bank charges from the PayPal feed.` : ''}`
  const { data, error } = await admin
    .from('invoice_payments')
    .insert({
      invoice_id: input.invoiceId,
      paid_on: input.paidOn,
      amount: input.amount,
      currency: input.currency,
      method: 'paypal',
      reference: input.captureId,
      notes: note,
      paypal_capture_id: input.captureId,
      bank_transaction_id: line?.id ?? null,
    })
    .select('id')
    .single<{ id: string }>()
  if (error) {
    // 23505: a parallel call recorded it first.
    if (error.code === '23505') {
      const { data: again } = await admin.from('invoice_payments').select('id').eq('paypal_capture_id', input.captureId).maybeSingle<{ id: string }>()
      return again?.id ?? null
    }
    throw new Error(`Failed to record PayPal payment: ${error.message}`)
  }
  if (line) {
    await admin
      .from('bank_transactions')
      .update({ review_status: 'matched', invoice_id: input.invoiceId, suggested_invoice_id: null, review_note: 'Paid through PayPal checkout.', reviewed_at: new Date().toISOString() })
      .eq('id', line.id)
      .eq('review_status', 'new')
  }
  return data.id
}

/** Orders still waiting, for the sync to pick up when the client closed the tab and the webhook never came. */
export async function settleOpenOrders(): Promise<number> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('paypal_orders')
    .select('order_id')
    .in('status', ['CREATED', 'APPROVED', 'PAYER_ACTION_REQUIRED', 'PENDING'])
    .gte('created_at', new Date(Date.now() - 4 * 86400000).toISOString())
    .limit(20)
  let paid = 0
  for (const row of (data ?? []) as Array<{ order_id: string }>) {
    const result = await settlePayPalOrder(row.order_id).catch(() => 'failed' as const)
    if (result === 'paid') paid += 1
  }
  return paid
}
