import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getCompanySettings, renderCompanyEmailFooterHtml } from '@/lib/company-settings'
import { getEnquiryById } from '@/lib/db/enquiries'
import { getInvoiceById } from '@/lib/db/invoices'
import { getQuoteById } from '@/lib/db/quotes'
import { DEFAULT_RESEND_FROM } from '@/lib/email/resend'
import { sendInvoiceEmail } from '@/lib/invoices/emails'
import { proposalPdfFilename, renderQuotePdf } from '@/lib/pdf/QuotePDF'
import { getPublicQuoteById } from '@/lib/quotes/public'
import { buildQuoteEmailHtml, buildQuoteEmailText } from '@/lib/quotes/emails'
import { proposalUrl, publishQuote, markQuoteSent } from '@/lib/quotes/publish'
import { defaultSelection } from '@/lib/quotes/selection'
import type { Enquiry } from '@/lib/types'
import { BRAND } from '@/lib/brand'

const EmailRecordSchema = z.object({
  kind: z.enum(['enquiry', 'quote', 'invoice']),
  id: z.string().uuid(),
  recipients: z.array(z.string().email()).min(1),
  subject: z.string().trim().min(1),
  message: z.string().optional().default(''),
  // Invoices only: a first send or a reminder, and the automatic reminders switch.
  purpose: z.enum(['send', 'reminder']).optional().default('send'),
  auto_reminders: z.boolean().optional(),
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
        proposalUrl: publicUrl,
      })

      await resend.emails.send({
        from: fromAddress,
        to: recipients,
        subject,
        replyTo: companySettings.company_email || undefined,
        html: buildQuoteEmailHtml({ message, quote: pq, publicUrl, companySettings }),
        text: buildQuoteEmailText({ message, quote: pq, publicUrl }),
        attachments: [
          {
            filename: proposalPdfFilename(pq),
            content: buffer.toString('base64'),
          },
        ],
      })

      // Emailing is what sends a quote: publishing alone leaves the status alone.
      await markQuoteSent(quote.id)

      return NextResponse.json({ success: true })
    }

    const invoice = await getInvoiceById(id, auth.supabase)

    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    }

    // Creates the client link if needed (a draft moves to sent), attaches the
    // PDF carrying the same link, and records the send or reminder.
    const { payUrl } = await sendInvoiceEmail({
      invoiceId: invoice.id,
      recipients,
      subject,
      message,
      purpose: parsed.data.purpose,
      client: auth.supabase as unknown as SupabaseClient,
      autoReminders: parsed.data.auto_reminders,
    })

    return NextResponse.json({ success: true, pay_url: payUrl })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to send email.' },
      { status: 500 }
    )
  }
}