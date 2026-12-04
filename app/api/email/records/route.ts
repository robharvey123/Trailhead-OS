import { NextResponse } from 'next/server'
import { Resend } from 'resend'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getCompanySettings, getBankAccountForCurrency, renderCompanyEmailFooterHtml, type CompanySettings } from '@/lib/company-settings'
import { getAccountById } from '@/lib/db/accounts'
import { getContactById } from '@/lib/db/contacts'
import { listPayments } from '@/lib/db/invoice-payments'
import { getRemittanceAccountsForInvoice } from '@/lib/db/remittance-accounts'
import { OUR_CHARGES_LINE, remittanceDisplayFields } from '@/lib/remittance'
import { getEnquiryById } from '@/lib/db/enquiries'
import { getInvoiceById } from '@/lib/db/invoices'
import { getQuoteById } from '@/lib/db/quotes'
import { getWorkstreams } from '@/lib/db/workstreams'
import { DEFAULT_RESEND_FROM } from '@/lib/email/resend'
import { renderInvoicePdf } from '@/lib/pdf/InvoicePDF'
import { proposalPdfFilename, renderQuotePdf } from '@/lib/pdf/QuotePDF'
import { getPublicQuoteById } from '@/lib/quotes/public'
import { proposalUrl, publishQuote } from '@/lib/quotes/publish'
import { defaultSelection } from '@/lib/quotes/selection'
import { calculateTotals, roundMoney, type Enquiry, type Invoice, type CardPaymentLink, type InvoicePayment, type QuoteListItem, type RemittanceAccount } from '@/lib/types'
import { formatMoney } from '@/lib/money'
import { activeCardLink } from '@/lib/revolut/card-links'
import { BRAND } from '@/lib/brand'

const EmailRecordSchema = z.object({
  kind: z.enum(['enquiry', 'quote', 'invoice']),
  id: z.string().uuid(),
  recipients: z.array(z.string().email()).min(1),
  subject: z.string().trim().min(1),
  message: z.string().optional().default(''),
})

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderMessageParagraphs(message: string) {
  if (!message.trim()) {
    return ''
  }

  return message
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br />')}</p>`)
    .join('')
}

function buildEnquirySummaryHtml(enquiry: Enquiry) {
  const entries: Array<[string, string]> = [
    ['Business', enquiry.biz_name],
    ['Contact', enquiry.contact_name],
    ['Email', enquiry.contact_email ?? '—'],
    ['Phone', enquiry.contact_phone ?? '—'],
    ['Business type', enquiry.biz_type ?? '—'],
    ['Project type', enquiry.project_type ?? '—'],
    ['Team size', enquiry.team_size ?? '—'],
    ['Team split', enquiry.team_split ?? '—'],
    ['Top features', enquiry.top_features.join(', ') || '—'],
    ['Calendar detail', enquiry.calendar_detail ?? '—'],
    ['Forms detail', enquiry.forms_detail ?? '—'],
    ['Devices', enquiry.devices.join(', ') || '—'],
    ['Offline capability', enquiry.offline_capability ?? '—'],
    ['Existing tools', enquiry.existing_tools ?? '—'],
    ['Pain points', enquiry.pain_points ?? '—'],
    ['Timeline', enquiry.timeline ?? '—'],
    ['Budget', enquiry.budget ?? '—'],
    ['Referral source', enquiry.referral_source ?? '—'],
    ['Extra context', enquiry.extra ?? '—'],
  ]

  return `
    <table style="width:100%;border-collapse:collapse">
      ${entries
        .map(
          ([label, value]) => `
            <tr>
              <td style="padding:10px 12px;border:1px solid ${BRAND.border};background:${BRAND.coolLight};font-weight:600;vertical-align:top">${escapeHtml(label)}</td>
              <td style="padding:10px 12px;border:1px solid ${BRAND.border};vertical-align:top;white-space:pre-wrap">${escapeHtml(value)}</td>
            </tr>
          `
        )
        .join('')}
    </table>
  `
}

function buildQuoteEmailHtml(message: string, quote: QuoteListItem, companySettings: CompanySettings, publicUrl: string | null) {
  // One bulletproof button (a padded link, no images, survives Outlook), the
  // plain URL under it for clients that strip styling, and the PDF attached.
  const link = publicUrl
    ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 8px">
      <tr><td style="border-radius:999px;background:${BRAND.navy}">
        <a href="${escapeHtml(publicUrl)}" style="display:inline-block;padding:13px 26px;font-weight:600;font-size:15px;color:${BRAND.paper};text-decoration:none;border-radius:999px">View your proposal</a>
      </td></tr>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:${BRAND.slate}">Or paste this link into your browser: ${escapeHtml(publicUrl)}</p>`
    : ''
  return `
    ${renderMessageParagraphs(message)}
    ${link}
    <p style="font-size:13px;color:${BRAND.slate}">${escapeHtml(quote.quote_number)}: ${escapeHtml(quote.title)}. A PDF copy is attached.</p>
    ${renderCompanyEmailFooterHtml(companySettings)}
  `
}

function buildRemittanceHtml(invoice: Invoice, accounts: RemittanceAccount[]) {
  if (accounts.length === 0) return ''
  const blocks = accounts
    .map((a) => {
      const rows = remittanceDisplayFields(a)
        .map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`)
        .join('<br />')
      return `<p style="margin:8px 0 0"><strong>${escapeHtml(a.label)}</strong><br />${rows}${a.notes ? `<br /><em>${escapeHtml(a.notes)}</em>` : ''}</p>`
    })
    .join('')
  const charges = accounts.some((a) => a.rail === 'swift')
    ? `<p style="margin:8px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(OUR_CHARGES_LINE)}</p>`
    : ''
  return `
    <div style="margin-top:16px;padding-top:12px;border-top:1px solid ${BRAND.border}">
      <p style="margin:0;font-weight:600">How to pay (${escapeHtml(invoice.currency ?? 'GBP')})</p>
      ${blocks}
      <p style="margin:8px 0 0"><strong>Payment reference: ${escapeHtml(invoice.invoice_number)}</strong></p>
      ${charges}
    </div>
  `
}

function buildInvoiceEmailHtml(message: string, invoice: Invoice, companySettings: CompanySettings, payments: InvoicePayment[], remittanceAccounts: RemittanceAccount[], cardLink: CardPaymentLink | null) {
  const totals = calculateTotals(invoice.line_items, invoice.vat_rate)
  const amountPaid = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0))
  const amountDue = roundMoney(totals.total - amountPaid)
  const currency = invoice.currency ?? 'GBP'
  const lines = [
    `<li>Amount due: <strong>${escapeHtml(formatMoney(Math.max(amountDue, 0), currency))}</strong>${amountPaid > 0 ? ` (${escapeHtml(formatMoney(amountPaid, currency))} already received)` : ''}</li>`,
  ]
  if (invoice.due_date) lines.push(`<li>Due date: <strong>${escapeHtml(invoice.due_date)}</strong></li>`)
  return `
    ${renderMessageParagraphs(message)}
    <p>Please find the attached invoice <strong>${escapeHtml(invoice.invoice_number)}</strong>.</p>
    <ul>${lines.join('')}</ul>
    ${cardLink && Math.abs(cardLink.amount - amountDue) < 0.005 ? `<p>Pay by card: <a href="${escapeHtml(cardLink.checkout_url)}">${escapeHtml(cardLink.checkout_url)}</a></p>` : ''}
    ${invoice.stripe_payment_link ? `<p>You can pay online here: <a href="${escapeHtml(invoice.stripe_payment_link)}">${escapeHtml(invoice.stripe_payment_link)}</a></p>` : ''}
    ${buildRemittanceHtml(invoice, remittanceAccounts)}
    ${renderCompanyEmailFooterHtml(companySettings)}
  `
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) {
    return auth.response
  }

  const body = await request.json().catch(() => null)
  const parsed = EmailRecordSchema.safeParse(body)

  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const resendKey = process.env.RESEND_API_KEY
  if (!resendKey) {
    return NextResponse.json({ error: 'RESEND_API_KEY is not configured.' }, { status: 500 })
  }

  const fromAddress = process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM
  const resend = new Resend(resendKey)

  try {
    const { kind, id, recipients, subject, message } = parsed.data
    const companySettings = await getCompanySettings(auth.supabase)

    if (kind === 'enquiry') {
      const enquiry = await getEnquiryById(id, auth.supabase)

      if (!enquiry) {
        return NextResponse.json({ error: 'Enquiry not found.' }, { status: 404 })
      }

      await resend.emails.send({
        from: fromAddress,
        to: recipients,
        subject,
        html: `
          ${renderMessageParagraphs(message)}
          <p>Discovery summary for <strong>${escapeHtml(enquiry.biz_name)}</strong>.</p>
          ${buildEnquirySummaryHtml(enquiry)}
          ${renderCompanyEmailFooterHtml(companySettings)}
        `,
      })

      return NextResponse.json({ success: true })
    }

    if (kind === 'quote') {
      const quote = await getQuoteById(id, auth.supabase)

      if (!quote) {
        return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
      }

      // "Send to client" publishes first, so the email always carries a live
      // link. Accepted, converted and declined quotes are emailed with whatever
      // link they already have (or none).
      let publicUrl = quote.public_token ? proposalUrl(quote.public_token) : null
      if (!publicUrl && (quote.status === 'draft' || quote.status === 'review' || quote.status === 'sent')) {
        const published = await publishQuote(quote.id)
        if (!published.ok) {
          return NextResponse.json(
            { error: `Not sent. The quote needs work before it can be shared: ${published.failures.join(' ')}`, failures: published.failures },
            { status: 422 }
          )
        }
        publicUrl = published.public_url
      }

      // Same projection and renderer the client gets: no internal fields can reach the attachment.
      const proposal = await getPublicQuoteById(quote.id)
      if (!proposal) {
        return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
      }
      const pq = proposal.publicQuote
      const acceptance = pq.state === 'accepted' ? pq.acceptance : null
      const buffer = await renderQuotePdf({
        quote: pq,
        selectedIds: acceptance ? acceptance.selected_line_item_ids : defaultSelection(pq.items),
        acceptance,
      })

      await resend.emails.send({
        from: fromAddress,
        to: recipients,
        subject,
        html: buildQuoteEmailHtml(message, quote, companySettings, publicUrl),
        attachments: [
          {
            filename: proposalPdfFilename(pq),
            content: buffer.toString('base64'),
          },
        ],
      })

      return NextResponse.json({ success: true })
    }

    const invoice = await getInvoiceById(id, auth.supabase)

    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    }

    const invoiceCurrency = invoice.currency ?? 'GBP'
    const [contact, invAccount, workstreams, bankAccount, payments, remittanceAccounts] = await Promise.all([
      invoice.contact_id ? getContactById(invoice.contact_id, auth.supabase).catch(() => null) : null,
      invoice.account_id ? getAccountById(invoice.account_id, auth.supabase).catch(() => null) : null,
      getWorkstreams(auth.supabase).catch(() => []),
      invoiceCurrency !== 'GBP' ? getBankAccountForCurrency(invoiceCurrency, auth.supabase).catch(() => null) : null,
      listPayments(id, auth.supabase).catch(() => []),
      getRemittanceAccountsForInvoice(invoice, auth.supabase).catch(() => []),
    ])
    const workstream = workstreams.find((item) => item.id === invoice.workstream_id) ?? null
    const buffer = await renderInvoicePdf(invoice, contact, workstream, companySettings, bankAccount, invAccount, payments, remittanceAccounts)

    await resend.emails.send({
      from: fromAddress,
      to: recipients,
      subject,
      html: buildInvoiceEmailHtml(message, invoice, companySettings, payments, remittanceAccounts, await activeCardLink('invoice', invoice.id).catch(() => null)),
      attachments: [
        {
          filename: `${invoice.invoice_number}.pdf`,
          content: buffer.toString('base64'),
        },
      ],
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to send email.' },
      { status: 500 }
    )
  }
}