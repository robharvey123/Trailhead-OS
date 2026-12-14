import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { renderCompanyEmailFooterHtml } from '@/lib/company-settings'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { loadInvoiceBundle, type InvoiceBundle } from '@/lib/invoices/bundle'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { ensureInvoiceLink } from '@/lib/invoices/links'
import { formatMoney } from '@/lib/money'
import { renderInvoiceBundlePdf } from '@/lib/pdf/InvoicePDF'
import { OUR_CHARGES_LINE } from '@/lib/remittance'
import { bankTransferRows } from '@/lib/invoices/bank'
import { onlineMethods, payOnlineSentence, type PaymentWordingInput } from '@/lib/invoices/payment-wording'
import { supabaseService } from '@/lib/supabase/service'
import { formatInvoiceDate } from '@/lib/invoices/schedule'
import type { Invoice, InvoiceReminderStage } from '@/lib/types'
import { invoiceNumberLabel } from '@/lib/invoices/revision-rules'

function wordingOf(bundle: InvoiceBundle): PaymentWordingInput {
  return { bankTransfer: bundle.bankTransfer !== false, card: Boolean(bundle.card), cardProvider: bundle.cardProvider ?? null, paypal: Boolean(bundle.paypal) }
}

/**
 * Client-facing invoice emails: the first send and every reminder. One
 * template: the message, an amount-due card with a "View and pay" button to
 * the client invoice page, bank transfer details, and the PDF attached (which
 * carries the same link).
 */

function paragraphs(message: string): string {
  if (!message.trim()) return ''
  return message
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replaceAll('\n', '<br />')}</p>`)
    .join('')
}

function bankBlock(bundle: InvoiceBundle): string {
  const currency = bundle.invoice.currency ?? 'GBP'
  const { rows, swift } = bankTransferRows(bundle)
  if (rows.length === 0) return ''
  const tr = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:3px 16px 3px 0;color:${BRAND.slate};font-size:13px;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:3px 0;font-size:13px;color:${BRAND.navy};font-weight:600">${escapeHtml(v)}</td></tr>`
    )
    .join('')
  return `
    <p style="margin:22px 0 6px;font-size:13px;color:${BRAND.slate}">Pay by bank transfer, in ${escapeHtml(currency)}, to:</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">${tr}</table>
    ${swift ? `<p style="margin:6px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(OUR_CHARGES_LINE)}</p>` : ''}`
}

export function buildInvoiceEmailHtml(input: { message: string; bundle: InvoiceBundle; payUrl: string | null; reminder?: boolean }): string {
  const { message, bundle, payUrl } = input
  const { invoice, totals, amountPaid, balance, companySettings } = bundle
  const currency = invoice.currency ?? 'GBP'
  const settled = balance <= 0.005
  const due = invoice.due_date ? formatInvoiceDate(invoice.due_date) : null
  const button = payUrl && !settled
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px">
        <tr><td style="border-radius:999px;background:${BRAND.navy}">
          <a href="${escapeHtml(payUrl)}" style="display:inline-block;padding:13px 28px;font-weight:600;font-size:15px;color:${BRAND.paper};text-decoration:none;border-radius:999px">View and pay invoice</a>
        </td></tr>
      </table>
      <p style="margin:0;font-size:12px;color:${BRAND.slate}">${escapeHtml(payOnlineSentence(wordingOf(bundle)))} Link: ${escapeHtml(payUrl)}</p>`
    : payUrl
      ? `<p style="margin:14px 0 0"><a href="${escapeHtml(payUrl)}" style="color:${BRAND.blueInk}">View invoice online</a></p>`
      : ''

  const card = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 4px;border:1px solid ${BRAND.border};border-radius:12px;background:${BRAND.coolLight}">
      <tr><td style="padding:20px 22px">
        <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.slate}">Invoice ${escapeHtml(invoiceNumberLabel(invoice.invoice_number, invoice.revision))}</p>
        <p style="margin:6px 0 0;font-size:28px;font-weight:700;color:${BRAND.navy}">${escapeHtml(formatMoney(settled ? totals.total : balance, currency))}</p>
        <p style="margin:4px 0 0;font-size:13px;color:${BRAND.body}">${
          settled
            ? 'Paid in full. Thank you.'
            : [
                amountPaid > 0 ? `${escapeHtml(formatMoney(amountPaid, currency))} already received` : null,
                due ? `Due ${escapeHtml(due)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')
        }</p>
        __BUTTON__
      </td></tr>
    </table>`
  const cardNoButton = card.replace('__BUTTON__', '')

  const cardWithButton = card.replace('__BUTTON__', button)
  if (bundle.directDebit && !settled) {
    const when = bundle.directDebit.chargeDate ? ` on or just after ${escapeHtml(formatInvoiceDate(bundle.directDebit.chargeDate))}` : ''
    const ddNote = `<p style="margin:18px 0 0;font-size:14px;color:${BRAND.navy};font-weight:600">Paid by Direct Debit</p>
      <p style="margin:4px 0 0;font-size:13px;color:${BRAND.body}">We will collect this from your account${when}. There is nothing you need to do.</p>
      ${payUrl ? `<p style="margin:14px 0 0"><a href="${escapeHtml(payUrl)}" style="color:${BRAND.blueInk}">View invoice online</a></p>` : ''}`
    return `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;color:${BRAND.body};max-width:580px">
    ${paragraphs(message)}
    ${cardNoButton}${ddNote}
    <p style="margin:22px 0 0;font-size:12px;color:${BRAND.slate}">A PDF copy is attached.</p>
    ${companySettings ? renderCompanyEmailFooterHtml(companySettings) : `<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}</p>`}
  </div>`
  }
  return `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;color:${BRAND.body};max-width:580px">
    ${paragraphs(message)}
    ${settled ? cardWithButton : `${cardNoButton}${bankBlock(bundle)}${button}`}
    <p style="margin:22px 0 0;font-size:12px;color:${BRAND.slate}">A PDF copy is attached.</p>
    ${companySettings ? renderCompanyEmailFooterHtml(companySettings) : `<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}</p>`}
  </div>`
}

/** Plain-text twin for clients that block HTML, and for spam scoring. */
function buildInvoiceEmailText(message: string, bundle: InvoiceBundle, payUrl: string | null): string {
  const currency = bundle.invoice.currency ?? 'GBP'
  const lines = [message.trim(), '', `Invoice ${invoiceNumberLabel(bundle.invoice.invoice_number, bundle.invoice.revision)}`]
  lines.push(bundle.balance > 0.005 ? `Amount due: ${formatMoney(bundle.balance, currency)}` : 'Paid in full. Thank you.')
  if (bundle.invoice.due_date && bundle.balance > 0.005) lines.push(`Due: ${formatInvoiceDate(bundle.invoice.due_date)}`)
  if (bundle.balance > 0.005 && bundle.directDebit) {
    lines.push('', `Paid by Direct Debit: we will collect this from your account${bundle.directDebit.chargeDate ? ` on or just after ${formatInvoiceDate(bundle.directDebit.chargeDate)}` : ''}. There is nothing you need to do.`)
    if (payUrl) lines.push('', `View online: ${payUrl}`)
    return lines.join('\n')
  }
  if (bundle.balance > 0.005) {
    const { rows } = bankTransferRows(bundle)
    if (rows.length > 0) lines.push('', `Pay by bank transfer, in ${currency}:`, ...rows.map(([k, v]) => `${k}: ${v}`))
  }
  if (payUrl) {
    const alts = onlineMethods(wordingOf(bundle))
    const how = [bundle.bankTransfer === false ? null : 'bank details', alts].filter(Boolean).join(', or ')
    lines.push('', `View and pay online${how ? ` (${how})` : ''}: ${payUrl}`)
  }
  return lines.join('\n')
}

export type SendInvoiceEmailInput = {
  invoiceId: string
  recipients: string[]
  subject: string
  message: string
  purpose: 'send' | 'reminder'
  stage?: InvoiceReminderStage | null
  /** Session client (RLS) for OS sends, service client for the cron. */
  client: SupabaseClient
  /** Set the invoice's automatic reminders on or off with this send. */
  autoReminders?: boolean
}

/**
 * Send the invoice (or a reminder) to the client. Makes sure the client link
 * exists first (a draft moves to sent), attaches the PDF with the same link,
 * then records who it went to and logs the event.
 */
export async function sendInvoiceEmail(input: SendInvoiceEmailInput): Promise<{ payUrl: string }> {
  if (!resend) throw new Error('RESEND_API_KEY is not configured.')

  const link = await ensureInvoiceLink(input.invoiceId)
  if (!link.ok) throw new Error(link.error)

  const { data, error } = await input.client.from('invoices').select('*').eq('id', input.invoiceId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Invoice not found.')
  const bundle = await loadInvoiceBundle(data as Invoice, input.client)
  const pdf = await renderInvoiceBundlePdf(bundle, link.url)

  const replyTo = bundle.companySettings?.company_email || COMPANY.email
  const { error: sendError } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: input.recipients,
    replyTo,
    subject: input.subject,
    html: buildInvoiceEmailHtml({ message: input.message, bundle, payUrl: link.url, reminder: input.purpose === 'reminder' }),
    text: buildInvoiceEmailText(input.message, bundle, link.url),
    attachments: [{ filename: `${bundle.invoice.invoice_number}.pdf`, content: Buffer.from(pdf).toString('base64') }],
  })
  if (sendError) throw new Error(sendError.message || 'Failed to send email.')

  // Bookkeeping with the service client: the send already happened, so a
  // missing column (migration not yet run) must not turn it into an error.
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { sent_to: input.recipients }
  if (input.purpose === 'send') patch.sent_at = now
  else patch.last_reminder_at = now
  if (typeof input.autoReminders === 'boolean') patch.auto_reminders = input.autoReminders
  const { error: patchError } = await supabaseService.from('invoices').update(patch).eq('id', input.invoiceId)
  if (patchError) console.error('[invoice] sent, but bookkeeping failed', patchError.message)

  if (input.purpose === 'send') {
    await logInvoiceEvent(input.invoiceId, 'sent', { recipients: input.recipients, subject: input.subject })
  } else if (input.stage !== undefined && input.stage !== 'manual' && input.stage !== null) {
    // Automatic stages are logged by the cron, which claims the stage before sending.
  } else {
    await logInvoiceEvent(input.invoiceId, 'reminder', { recipients: input.recipients, subject: input.subject }, 'manual')
  }
  return { payUrl: link.url }
}
