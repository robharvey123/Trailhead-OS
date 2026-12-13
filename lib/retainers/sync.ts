import { deletePayment, recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { getBillingRequest, getMandate, getPayment, getPayout, type GcEvent } from '@/lib/gocardless/client'
import { notifyRob } from '@/lib/quotes/notify'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { supabaseService } from '@/lib/supabase/service'
import { roundMoney } from '@/lib/types'
import { collectOutstanding, osRetainerPath, retryDateFor } from './billing'
import { MANDATE_LABEL, MANDATE_USABLE } from './data'
import { addDays, longDate } from './schedule'

/**
 * GoCardless webhook handling. The event only says what changed; every
 * resource is read back from the API, so a forged or replayed body can never
 * write anything GoCardless does not confirm.
 */

const MANDATE_DEAD = new Set(['failed', 'cancelled', 'expired', 'blocked', 'consumed', 'suspended_by_payer'])

function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
}

export async function handleEvent(event: GcEvent): Promise<void> {
  switch (event.resource_type) {
    case 'billing_requests':
      if (event.links.billing_request) await syncBillingRequest(event.links.billing_request)
      return
    case 'mandates':
      if (event.links.mandate) await syncMandate(event.links.mandate, event)
      return
    case 'payments':
      if (event.links.payment) await syncPayment(event.links.payment, event)
      return
    case 'payouts':
      if (event.links.payout) await syncPayout(event.links.payout)
      return
    default:
      return
  }
}

export async function syncBillingRequest(id: string): Promise<void> {
  const br = await getBillingRequest(id)
  const retainerId = br.metadata?.retainer_id
  let query = supabaseService.from('retainers').select('id, gocardless_mandate_id')
  query = retainerId ? query.eq('id', retainerId) : query.eq('gocardless_billing_request_id', id)
  const { data: retainer } = await query.maybeSingle()
  if (!retainer) return
  const mandateId = br.links?.mandate_request_mandate ?? null
  await supabaseService
    .from('retainers')
    .update({
      gocardless_billing_request_id: id,
      ...(br.links?.customer ? { gocardless_customer_id: br.links.customer } : {}),
      ...(mandateId ? { gocardless_mandate_id: mandateId } : {}),
    })
    .eq('id', retainer.id)
  if (mandateId) await syncMandate(mandateId)
}

export async function syncMandate(id: string, event?: GcEvent): Promise<void> {
  const mandate = await getMandate(id)
  const { data: retainer } = await supabaseService
    .from('retainers')
    .select('id, title, mandate_status, status')
    .eq('gocardless_mandate_id', id)
    .maybeSingle<{ id: string; title: string; mandate_status: string | null; status: string }>()
  if (!retainer) return
  await supabaseService
    .from('retainers')
    .update({
      mandate_status: mandate.status,
      mandate_reference: mandate.reference ?? null,
      mandate_next_possible_charge_date: mandate.next_possible_charge_date ?? null,
    })
    .eq('id', retainer.id)

  const was = retainer.mandate_status
  if (MANDATE_USABLE.has(mandate.status) && !MANDATE_USABLE.has(was ?? '')) {
    await notifyRob({
      subject: `Direct Debit set up: ${retainer.title}`,
      lines: [`The client set up their Direct Debit for ${retainer.title}. Unpaid invoices on this retainer are now being collected.`],
      osPath: osRetainerPath(retainer.id),
      pushTitle: 'Direct Debit set up',
      pushBody: retainer.title,
      tag: `retainer:${retainer.id}:mandate`,
      category: 'push_payments',
    })
    await collectOutstanding(retainer.id)
  } else if (MANDATE_DEAD.has(mandate.status) && was !== mandate.status && retainer.status !== 'cancelled') {
    await notifyRob({
      subject: `Direct Debit ${MANDATE_LABEL[mandate.status]?.toLowerCase() ?? mandate.status}: ${retainer.title}`,
      lines: [
        `The Direct Debit for ${retainer.title} is now ${MANDATE_LABEL[mandate.status]?.toLowerCase() ?? mandate.status}.`,
        event?.details?.description ?? '',
        'Future invoices will not be collected automatically. Send the client a new setup link or switch the retainer to bank transfer.',
      ].filter(Boolean),
      osPath: osRetainerPath(retainer.id),
      pushTitle: 'Direct Debit stopped',
      pushBody: retainer.title,
      tag: `retainer:${retainer.id}:mandate`,
      category: 'push_payments',
    })
  }
}

export async function syncPayment(id: string, event?: GcEvent): Promise<void> {
  const payment = await getPayment(id)
  const { data: row } = await supabaseService
    .from('gocardless_payments')
    .select('*')
    .eq('gocardless_payment_id', id)
    .maybeSingle<{
      id: string
      invoice_id: string | null
      retainer_id: string | null
      status: string
      retry_count: number
      invoice_payment_id: string | null
    }>()
  if (!row) return

  const patch: Record<string, unknown> = {
    status: payment.status,
    charge_date: payment.charge_date,
    payout_id: payment.links?.payout ?? null,
  }

  const amount = roundMoney(payment.amount / 100)
  const { data: invoice } = row.invoice_id
    ? await supabaseService.from('invoices').select('id, invoice_number, status').eq('id', row.invoice_id).maybeSingle<{ id: string; invoice_number: string; status: string }>()
    : { data: null }

  if ((payment.status === 'confirmed' || payment.status === 'paid_out') && invoice && !row.invoice_payment_id) {
    // Collected from the client. The money is with GoCardless until the payout,
    // so the books hold it in 1260 GoCardless clearing.
    const { data: created, error } = await supabaseService
      .from('invoice_payments')
      .insert({
        invoice_id: invoice.id,
        paid_on: payment.charge_date,
        amount,
        currency: payment.currency,
        method: 'direct_debit',
        reference: payment.id,
        notes: 'Collected by Direct Debit through GoCardless.',
        gocardless_payment_id: payment.id,
      })
      .select('id')
      .maybeSingle()
    if (error && error.code !== '23505') throw new Error(`Failed to record Direct Debit payment: ${error.message}`)
    let paymentId = created?.id as string | undefined
    if (!paymentId) {
      const { data: existing } = await supabaseService.from('invoice_payments').select('id').eq('gocardless_payment_id', payment.id).maybeSingle()
      paymentId = existing?.id as string | undefined
    }
    if (paymentId) patch.invoice_payment_id = paymentId
    const next = await recalcInvoicePaymentState(invoice.id, supabaseService)
    if (invoice.status !== 'paid' && next.status === 'paid') await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
  }

  if (payment.status === 'failed' && row.status !== 'failed') {
    const retryOn = retryDateFor(row.retry_count, today())
    patch.failure_reason = event?.details?.description ?? null
    patch.retry_due_on = retryOn
    if (invoice && !retryOn) {
      // Out of retries: the client pays another way, so reminders come back on.
      await supabaseService.from('invoices').update({ auto_reminders: true }).eq('id', invoice.id)
    }
    await notifyRob({
      subject: `Direct Debit failed: invoice ${invoice?.invoice_number ?? ''}`.trim(),
      lines: [
        `GoCardless could not collect £${amount.toFixed(2)} for invoice ${invoice?.invoice_number ?? ''}.`,
        event?.details?.description ?? '',
        retryOn ? `It will be tried again on ${longDate(retryOn)}.` : 'It has already been retried once. Automatic reminders are now on for the invoice.',
      ].filter(Boolean),
      osPath: row.retainer_id ? osRetainerPath(row.retainer_id) : invoice ? `/invoicing/${invoice.id}` : '/retainers',
      pushTitle: 'Direct Debit failed',
      pushBody: `Invoice ${invoice?.invoice_number ?? ''}`,
      tag: `gc-payment:${id}`,
      category: 'push_payments',
    })
  }

  if ((payment.status === 'charged_back' || payment.status === 'late_failure_settled') && row.status !== payment.status) {
    // The client's bank took the money back: the invoice is owed again.
    if (row.invoice_payment_id) {
      await deletePayment(row.invoice_payment_id, supabaseService).catch((err: unknown) => console.error('[gocardless] chargeback reversal failed', err))
      patch.invoice_payment_id = null
    }
    if (invoice) await supabaseService.from('invoices').update({ auto_reminders: true }).eq('id', invoice.id)
    await notifyRob({
      subject: `Direct Debit charged back: invoice ${invoice?.invoice_number ?? ''}`.trim(),
      lines: [
        `The client's bank reversed the £${amount.toFixed(2)} Direct Debit for invoice ${invoice?.invoice_number ?? ''}. The invoice is open again and reminders are on.`,
        event?.details?.description ?? '',
      ].filter(Boolean),
      osPath: invoice ? `/invoicing/${invoice.id}` : '/retainers',
      pushTitle: 'Direct Debit charged back',
      pushBody: `Invoice ${invoice?.invoice_number ?? ''}`,
      tag: `gc-payment:${id}`,
      category: 'push_payments',
    })
  }

  if (payment.status === 'cancelled' || payment.status === 'customer_approval_denied') patch.retry_due_on = null

  await supabaseService.from('gocardless_payments').update(patch).eq('id', row.id)
}

export async function syncPayout(id: string): Promise<void> {
  const payout = await getPayout(id)
  const { error } = await supabaseService.from('gocardless_payouts').upsert(
    {
      gocardless_payout_id: payout.id,
      amount: roundMoney(payout.amount / 100),
      deducted_fees: roundMoney((payout.deducted_fees ?? 0) / 100),
      currency: payout.currency,
      arrival_date: payout.arrival_date,
      reference: payout.reference,
      status: payout.status,
    },
    { onConflict: 'gocardless_payout_id' }
  )
  if (error) throw new Error(error.message)
  await matchPayoutsToBank()
}

/**
 * Explain each GoCardless payout's bank line to 1260 GoCardless clearing, so
 * the books see: payments in (Dr 1260), fees out (Cr 1260), payout to the bank
 * (Cr 1260). Runs after every payout event and in the daily cron, because the
 * bank feed can see the money before or after GoCardless says it is paid.
 */
export async function matchPayoutsToBank(): Promise<number> {
  const { data: payouts } = await supabaseService
    .from('gocardless_payouts')
    .select('id, amount, currency, arrival_date, reference')
    .is('bank_transaction_id', null)
    .gt('amount', 0)
  let matched = 0
  for (const p of payouts ?? []) {
    if (!p.arrival_date) continue
    const from = `${addDays(p.arrival_date as string, -2)}T00:00:00Z`
    const to = `${addDays(p.arrival_date as string, 5)}T23:59:59Z`
    const { data: lines } = await supabaseService
      .from('bank_transactions')
      .select('id, amount, description, merchant_name, reference, occurred_at')
      .eq('direction', 'in')
      .eq('currency', p.currency as string)
      .eq('review_status', 'new')
      .gte('occurred_at', from)
      .lte('occurred_at', to)
    const amount = Number(p.amount)
    const candidates = (lines ?? []).filter((l) => Math.abs(Number(l.amount) - amount) < 0.005)
    const named = candidates.filter((l) =>
      [l.description, l.merchant_name, l.reference].some(
        (t) => typeof t === 'string' && (/gocardless/i.test(t) || (p.reference && t.toLowerCase().includes(String(p.reference).toLowerCase())))
      )
    )
    const line = named[0] ?? (candidates.length === 1 ? candidates[0] : null)
    if (!line) continue
    const { error: lineErr } = await supabaseService
      .from('bank_transactions')
      .update({
        review_status: 'explained',
        ledger_account_code: '1260',
        reviewed_at: new Date().toISOString(),
        review_note: `GoCardless payout ${p.reference ?? ''}`.trim(),
      })
      .eq('id', line.id)
      .eq('review_status', 'new')
    if (lineErr) continue
    await supabaseService.from('gocardless_payouts').update({ bank_transaction_id: line.id }).eq('id', p.id)
    matched++
  }
  return matched
}
