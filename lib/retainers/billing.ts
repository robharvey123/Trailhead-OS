import { getAccountById } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { recalcInvoicePaymentState } from '@/lib/db/invoice-payments'
import { createPayment as gcCreatePayment, getMandate, gocardlessConfigured, retryPayment } from '@/lib/gocardless/client'
import { deriveInvoiceBillTo } from '@/lib/invoice-bill-to'
import { loadAccountsContact } from '@/lib/invoices/accounts-contact'
import { sendInvoiceEmail } from '@/lib/invoices/emails'
import { notifyRob } from '@/lib/quotes/notify'
import { supabaseService } from '@/lib/supabase/service'
import { calculateTotals, roundMoney, type Invoice, type LineItem } from '@/lib/types'
import { MANDATE_USABLE, loadRetainer, mapRetainer, type RetainerWithLines } from './data'
import { addDays, addMonth, addWorkingDays, dueBillingDates, longDate, MAX_RETRIES, periodLabel, RETRY_AFTER_WORKING_DAYS } from './schedule'

/**
 * The monthly retainer run: raise each invoice that is due, email it, and
 * collect it by Direct Debit where the client has a mandate. Everything here
 * is safe to run more than once: invoices are unique per retainer and month,
 * GoCardless writes carry idempotency keys, and payments are unique per
 * GoCardless payment id.
 */

/** GoCardless payment states that are still on their way to being paid. */
export const LIVE_PAYMENT = new Set(['pending_customer_approval', 'pending_submission', 'submitted', 'confirmed', 'paid_out'])

export interface RunResult {
  raised: Array<{ retainer: string; invoice: string; period: string }>
  collected: Array<{ invoice: string; payment: string; charge_date: string }>
  retried: Array<{ invoice: string; payment: string }>
  errors: string[]
}

function osRetainerPath(id: string): string {
  return `/retainers/${id}`
}

function invoiceLines(retainer: RetainerWithLines, billingDate: string): LineItem[] {
  const label = periodLabel(billingDate)
  return retainer.lines.map((line) => ({
    id: crypto.randomUUID(),
    description: `${line.description}, ${label}`,
    qty: line.qty,
    unit_price: line.unit_price,
  }))
}

/**
 * Raise the invoice for one billing date. Returns the new invoice id, or the
 * existing one when that month was already raised.
 */
export async function raiseRetainerInvoice(
  retainer: RetainerWithLines,
  billingDate: string,
  today: string
): Promise<{ invoiceId: string; created: boolean }> {
  const { data: existing } = await supabaseService
    .from('invoices')
    .select('id')
    .eq('retainer_id', retainer.id)
    .eq('retainer_period_start', billingDate)
    .is('deleted_at', null)
    .maybeSingle()
  if (existing) return { invoiceId: existing.id as string, created: false }
  if (retainer.lines.length === 0) throw new Error('This retainer has no lines to bill.')

  const [account, contact] = await Promise.all([
    retainer.account_id ? getAccountById(retainer.account_id, supabaseService).catch(() => null) : null,
    retainer.contact_id ? getContactById(retainer.contact_id, supabaseService).catch(() => null) : null,
  ])
  const accountsContact = await loadAccountsContact(account, supabaseService).catch(() => null)
  const billTo = deriveInvoiceBillTo(account, contact, accountsContact)
  const dd = retainer.collection_method === 'direct_debit'
  const issueDate = today < billingDate ? today : billingDate
  const dueDate = dd ? (billingDate > today ? billingDate : today) : addDays(issueDate, retainer.payment_terms_days)
  const note = dd
    ? `${periodLabel(billingDate)} retainer. Collected by Direct Debit on or just after ${longDate(dueDate)}.`
    : `${periodLabel(billingDate)} retainer.`

  const { data, error } = await supabaseService
    .from('invoices')
    .insert({
      account_id: retainer.account_id,
      contact_id: retainer.contact_id,
      workstream_id: retainer.workstream_id,
      status: 'draft',
      issue_date: issueDate,
      due_date: dueDate,
      line_items: invoiceLines(retainer, billingDate),
      vat_rate: retainer.vat_rate,
      currency: 'GBP',
      fx_rate_to_gbp: 1,
      ...billTo,
      notes: [note, retainer.notes].filter(Boolean).join('\n\n'),
      retainer_id: retainer.id,
      retainer_period_start: billingDate,
      // Shows the invoice on the engagement's page and in its billing totals.
      ...(retainer.engagement_id ? { engagement_id: retainer.engagement_id } : {}),
      // Direct Debit collects itself; reminders would only confuse the client.
      auto_reminders: !dd,
    })
    .select('id')
    .single()
  if (error) {
    if (error.code === '23505') {
      const { data: again } = await supabaseService
        .from('invoices')
        .select('id')
        .eq('retainer_id', retainer.id)
        .eq('retainer_period_start', billingDate)
        .is('deleted_at', null)
        .maybeSingle()
      if (again) return { invoiceId: again.id as string, created: false }
    }
    throw new Error(error.message)
  }
  return { invoiceId: data.id as string, created: true }
}

function firstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? ''
}

/** Email a retainer invoice to the client (moves it from draft to sent). */
export async function sendRetainerInvoice(retainer: RetainerWithLines, invoiceId: string): Promise<boolean> {
  const { data: invoice } = await supabaseService
    .from('invoices')
    .select('id, invoice_number, bill_to_email, retainer_period_start')
    .eq('id', invoiceId)
    .maybeSingle<{ id: string; invoice_number: string; bill_to_email: string | null; retainer_period_start: string | null }>()
  if (!invoice) return false
  const to = invoice.bill_to_email || retainer.signer_email
  if (!to) return false
  const contactName = retainer.contact_id
    ? ((await supabaseService.from('contacts').select('name').eq('id', retainer.contact_id).maybeSingle()).data?.name as string | undefined)
    : undefined
  const greeting = firstName(contactName ?? retainer.signer_name) || 'there'
  const period = invoice.retainer_period_start ? periodLabel(invoice.retainer_period_start) : 'this month'
  await sendInvoiceEmail({
    invoiceId,
    recipients: [to],
    subject: `Invoice ${invoice.invoice_number}: ${retainer.title}, ${period}`,
    message: `Hi ${greeting},\n\nHere is your invoice for ${retainer.title}, ${period}.\n\nThanks,\nRob`,
    purpose: 'send',
    client: supabaseService,
    autoReminders: retainer.collection_method !== 'direct_debit',
  })
  return true
}

async function invoiceBalance(invoiceId: string): Promise<{ invoice: Invoice; balance: number } | null> {
  const { data: invoice } = await supabaseService.from('invoices').select('*').eq('id', invoiceId).maybeSingle()
  if (!invoice) return null
  const { data: payments } = await supabaseService.from('invoice_payments').select('amount').eq('invoice_id', invoiceId)
  const paid = roundMoney((payments ?? []).reduce((sum, p) => sum + Number(p.amount), 0))
  const total = calculateTotals((invoice as Invoice).line_items, (invoice as Invoice).vat_rate).total
  return { invoice: invoice as Invoice, balance: Math.max(roundMoney(total - paid), 0) }
}

/**
 * Ask GoCardless to collect an invoice's balance against the retainer's
 * mandate. Does nothing when a collection is already on its way.
 */
export async function collectInvoice(
  invoiceId: string
): Promise<{ ok: true; paymentId: string; chargeDate: string; already: boolean } | { ok: false; reason: string }> {
  if (!gocardlessConfigured()) return { ok: false, reason: 'GoCardless is not set up.' }
  const state = await invoiceBalance(invoiceId)
  if (!state) return { ok: false, reason: 'Invoice not found.' }
  const { invoice, balance } = state
  if (invoice.deleted_at || invoice.status === 'cancelled') return { ok: false, reason: 'The invoice is cancelled.' }
  if (invoice.status === 'draft') return { ok: false, reason: 'Send the invoice before collecting it.' }
  if (balance <= 0.005) return { ok: false, reason: 'Nothing left to collect.' }
  if ((invoice.currency ?? 'GBP') !== 'GBP') return { ok: false, reason: 'Direct Debit collects pounds only.' }
  if (!invoice.retainer_id) return { ok: false, reason: 'Only retainer invoices are collected by Direct Debit.' }

  const retainer = await loadRetainer(invoice.retainer_id)
  if (!retainer?.gocardless_mandate_id) return { ok: false, reason: 'The client has not set up their Direct Debit yet.' }

  const { data: existing } = await supabaseService
    .from('gocardless_payments')
    .select('gocardless_payment_id, status, charge_date')
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: false })
  const live = (existing ?? []).find((p) => LIVE_PAYMENT.has(p.status as string) && p.status !== 'paid_out' && p.status !== 'confirmed')
  if (live) return { ok: true, paymentId: live.gocardless_payment_id as string, chargeDate: (live.charge_date as string) ?? '', already: true }

  const mandate = await getMandate(retainer.gocardless_mandate_id)
  await supabaseService
    .from('retainers')
    .update({ mandate_status: mandate.status, mandate_next_possible_charge_date: mandate.next_possible_charge_date ?? null })
    .eq('id', retainer.id)
  if (!MANDATE_USABLE.has(mandate.status)) return { ok: false, reason: `The Direct Debit is ${mandate.status.replaceAll('_', ' ')}.` }

  const earliest = mandate.next_possible_charge_date ?? null
  const wanted = invoice.due_date ?? null
  const chargeDate = wanted && (!earliest || wanted >= earliest) ? wanted : null
  const attempt = (existing ?? []).length + 1

  const payment = await gcCreatePayment({
    mandateId: retainer.gocardless_mandate_id,
    amountPence: Math.round(balance * 100),
    chargeDate,
    description: `Invoice ${invoice.invoice_number}`,
    invoiceId,
    idempotencyKey: `invoice-${invoiceId}-${attempt}`,
  })

  const { error } = await supabaseService.from('gocardless_payments').upsert(
    {
      gocardless_payment_id: payment.id,
      invoice_id: invoiceId,
      retainer_id: retainer.id,
      mandate_id: retainer.gocardless_mandate_id,
      amount: roundMoney(payment.amount / 100),
      currency: payment.currency,
      charge_date: payment.charge_date,
      status: payment.status,
    },
    { onConflict: 'gocardless_payment_id' }
  )
  if (error) throw new Error(error.message)

  // The invoice falls due on the day the money is taken.
  if (payment.charge_date && payment.charge_date !== invoice.due_date) {
    await supabaseService.from('invoices').update({ due_date: payment.charge_date }).eq('id', invoiceId)
    await recalcInvoicePaymentState(invoiceId, supabaseService).catch(() => undefined)
  }
  return { ok: true, paymentId: payment.id, chargeDate: payment.charge_date, already: false }
}

/** Collect every sent, unpaid invoice of a retainer. Used when a mandate goes live. */
export async function collectOutstanding(retainerId: string): Promise<RunResult['collected']> {
  const { data: invoices } = await supabaseService
    .from('invoices')
    .select('id')
    .eq('retainer_id', retainerId)
    .in('status', ['sent', 'part_paid', 'overdue'])
    .is('deleted_at', null)
  const out: RunResult['collected'] = []
  for (const inv of invoices ?? []) {
    const res = await collectInvoice(inv.id as string)
    if (res.ok && !res.already) out.push({ invoice: inv.id as string, payment: res.paymentId, charge_date: res.chargeDate })
  }
  return out
}

/** Bring next_invoice_date up to date after raising. */
async function advance(retainerId: string, lastBilled: string): Promise<void> {
  await supabaseService
    .from('retainers')
    .update({ next_invoice_date: addMonth(lastBilled), last_invoiced_at: new Date().toISOString() })
    .eq('id', retainerId)
}

/** The daily run. */
export async function runRetainers(today: string): Promise<RunResult> {
  const result: RunResult = { raised: [], collected: [], retried: [], errors: [] }

  // 1. Raise what is due.
  const { data: rows, error } = await supabaseService
    .from('retainers')
    .select('*')
    .eq('status', 'active')
    .not('next_invoice_date', 'is', null)
  if (error) {
    result.errors.push(error.message)
    return result
  }
  for (const row of rows ?? []) {
    const base = mapRetainer(row as Record<string, unknown>)
    const dates = dueBillingDates({ nextInvoiceDate: base.next_invoice_date, endDate: base.end_date, method: base.collection_method, today })
    if (dates.length === 0) {
      // Past the end date: stop the retainer.
      if (base.end_date && base.next_invoice_date && base.next_invoice_date > base.end_date) {
        await supabaseService.from('retainers').update({ status: 'cancelled', next_invoice_date: null }).eq('id', base.id)
      }
      continue
    }
    const retainer = await loadRetainer(base.id)
    if (!retainer) continue
    for (const billingDate of dates) {
      try {
        const { invoiceId, created } = await raiseRetainerInvoice(retainer, billingDate, today)
        await advance(retainer.id, billingDate)
        if (!created) continue
        const { data: inv } = await supabaseService.from('invoices').select('invoice_number').eq('id', invoiceId).maybeSingle()
        result.raised.push({ retainer: retainer.id, invoice: (inv?.invoice_number as string) ?? invoiceId, period: billingDate })
        let sent = false
        if (retainer.auto_send) {
          sent = await sendRetainerInvoice(retainer, invoiceId).catch((err: unknown) => {
            result.errors.push(`Send ${invoiceId}: ${err instanceof Error ? err.message : String(err)}`)
            return false
          })
        }
        if (!sent) {
          await notifyRob({
            subject: `Retainer invoice ready to send: ${retainer.title}, ${periodLabel(billingDate)}`,
            lines: [
              `The ${periodLabel(billingDate)} invoice for ${retainer.title} is raised as a draft.`,
              retainer.auto_send ? 'It could not be emailed because the client has no email address on file.' : 'Automatic sending is off for this retainer, so check it and send it.',
            ],
            osPath: `/invoicing/${invoiceId}`,
            pushTitle: 'Retainer invoice to send',
            pushBody: `${retainer.title}, ${periodLabel(billingDate)}`,
            tag: `retainer:${retainer.id}:${billingDate}`,
            category: 'push_invoices',
          })
        }
      } catch (err) {
        result.errors.push(`Retainer ${retainer.id} ${billingDate}: ${err instanceof Error ? err.message : String(err)}`)
        break
      }
    }
  }

  // 2. Collect sent, unpaid Direct Debit invoices (new ones, and any Rob sent by hand).
  const { data: ddRetainers } = await supabaseService
    .from('retainers')
    .select('id')
    .eq('collection_method', 'direct_debit')
    .in('status', ['active', 'paused'])
    .not('gocardless_mandate_id', 'is', null)
    .in('mandate_status', [...MANDATE_USABLE])
  if (gocardlessConfigured()) {
    for (const r of ddRetainers ?? []) {
      try {
        result.collected.push(...(await collectOutstanding(r.id as string)))
      } catch (err) {
        result.errors.push(`Collect ${r.id as string}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    // 3. Retry failed collections whose retry date has come.
    result.retried.push(...(await retryDue(today, result.errors)))
  }

  return result
}

async function retryDue(today: string, errors: string[]): Promise<RunResult['retried']> {
  const { data } = await supabaseService
    .from('gocardless_payments')
    .select('id, gocardless_payment_id, invoice_id, retry_count')
    .eq('status', 'failed')
    .lte('retry_due_on', today)
  const out: RunResult['retried'] = []
  for (const row of data ?? []) {
    try {
      const state = row.invoice_id ? await invoiceBalance(row.invoice_id as string) : null
      if (!state || state.balance <= 0.005 || state.invoice.status === 'cancelled') {
        await supabaseService.from('gocardless_payments').update({ retry_due_on: null }).eq('id', row.id)
        continue
      }
      const payment = await retryPayment(row.gocardless_payment_id as string, null)
      await supabaseService
        .from('gocardless_payments')
        .update({ status: payment.status, charge_date: payment.charge_date, retry_count: Number(row.retry_count) + 1, retry_due_on: null, failure_reason: null })
        .eq('id', row.id)
      out.push({ invoice: row.invoice_id as string, payment: row.gocardless_payment_id as string })
    } catch (err) {
      errors.push(`Retry ${row.gocardless_payment_id as string}: ${err instanceof Error ? err.message : String(err)}`)
      await supabaseService.from('gocardless_payments').update({ retry_due_on: null }).eq('id', row.id)
    }
  }
  return out
}

/** When a failed payment should be retried, or null when it has had its retry. */
export function retryDateFor(retryCount: number, today: string): string | null {
  return retryCount < MAX_RETRIES ? addWorkingDays(today, RETRY_AFTER_WORKING_DAYS) : null
}

export { osRetainerPath }
