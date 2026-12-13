import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { renderCompanyEmailFooterHtml, type CompanySettings } from '@/lib/company-settings'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { gbp, longDate } from '@/lib/quotes/format'
import { defaultSelection, selectionTotals } from '@/lib/quotes/selection'
import type { PublicQuote, PublicQuoteAcceptance } from '@/lib/types'

/**
 * Customer-facing proposal emails. Same sender as app/api/email/records
 * (RESEND_FROM_EMAIL or the default notifications address); replies go to Rob.
 * No em dashes in any of this copy.
 */

function paragraphs(message: string): string {
  if (!message.trim()) return ''
  return message
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replaceAll('\n', '<br />')}</p>`)
    .join('')
}

function button(href: string, label: string): string {
  // A padded link in a table cell: no images, survives Outlook.
  return `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px">
        <tr><td style="border-radius:999px;background:${BRAND.navy}">
          <a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 28px;font-weight:600;font-size:15px;color:${BRAND.paper};text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>
        </td></tr>
      </table>`
}

/** The amount card shared by the quote email and the acceptance confirmation, same shape as the invoice email's. */
function quoteCard(input: { eyebrow: string; amount: string; sub: string; inner?: string }): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 4px;border:1px solid ${BRAND.border};border-radius:12px;background:${BRAND.coolLight}">
      <tr><td style="padding:20px 22px">
        <p style="margin:0;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.slate}">${escapeHtml(input.eyebrow)}</p>
        <p style="margin:6px 0 0;font-size:28px;font-weight:700;color:${BRAND.navy}">${escapeHtml(input.amount)}</p>
        <p style="margin:4px 0 0;font-size:13px;color:${BRAND.body}">${input.sub}</p>
        ${input.inner ?? ''}
      </td></tr>
    </table>`
}

function quoteFigures(quote: PublicQuote) {
  const accepted = quote.state === 'accepted' && quote.acceptance
  const chosen = accepted ? selectionTotals(quote.items, quote.acceptance!.selected_line_item_ids, quote.vat_rate) : selectionTotals(quote.items, defaultSelection(quote.items), quote.vat_rate)
  const total = accepted ? quote.acceptance!.total : chosen.total
  const optional = quote.items.filter((i) => i.optional)
  const full = selectionTotals(quote.items, optional.map((i) => i.id), quote.vat_rate).total
  return { total, monthly: chosen.monthly.total, full: !accepted && full > total + 0.005 ? full : null, optionalCount: optional.length }
}

/**
 * The quote email: the message, an amount card with a View proposal button to
 * the client page, and the PDF attached (which carries the same link). Same
 * template shape as the invoice email.
 */
export function buildQuoteEmailHtml(input: {
  message: string
  quote: PublicQuote
  publicUrl: string | null
  companySettings: CompanySettings | null
}): string {
  const { quote, publicUrl } = input
  const f = quoteFigures(quote)
  const accepted = quote.state === 'accepted'
  const sub = [
    accepted && quote.acceptance ? `Accepted ${escapeHtml(longDate(quote.acceptance.accepted_at))}` : null,
    !accepted && quote.valid_until ? `Valid until ${escapeHtml(longDate(quote.valid_until))}` : null,
    f.monthly > 0 && f.total > 0 ? `then ${escapeHtml(gbp(f.monthly))} a month` : null,
    quote.vat_rate > 0 ? 'incl. VAT' : null,
    f.full ? `up to ${escapeHtml(gbp(f.full))} with every option` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const cta = publicUrl
    ? `${button(publicUrl, accepted ? 'View your proposal' : 'View and accept proposal')}
      <p style="margin:0;font-size:12px;color:${BRAND.slate}">${
        accepted ? '' : f.optionalCount > 0 ? 'Switch options on or off, see the total update, and accept online. ' : 'Read it in full and accept online. '
      }Link: ${escapeHtml(publicUrl)}</p>`
    : ''
  return `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;color:${BRAND.body};max-width:580px">
    ${paragraphs(input.message)}
    ${quoteCard({ eyebrow: `Quote ${quote.quote_number}`, amount: f.total <= 0 && f.monthly > 0 ? `${gbp(f.monthly)} a month` : gbp(f.total), sub: `${escapeHtml(quote.title)}${sub ? `<br />${sub}` : ''}`, inner: cta })}
    <p style="margin:22px 0 0;font-size:12px;color:${BRAND.slate}">A PDF copy is attached.</p>
    ${input.companySettings ? renderCompanyEmailFooterHtml(input.companySettings) : `<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}</p>`}
  </div>`
}

/** Plain-text twin for clients that block HTML, and for spam scoring. */
export function buildQuoteEmailText(input: { message: string; quote: PublicQuote; publicUrl: string | null }): string {
  const f = quoteFigures(input.quote)
  const vat = input.quote.vat_rate > 0 ? ' including VAT' : ''
  const lines = [input.message.trim(), '', `Quote ${input.quote.quote_number}: ${input.quote.title}`]
  if (f.total > 0 || f.monthly <= 0) lines.push(`${f.monthly > 0 ? 'One-off total' : 'Total'}: ${gbp(f.total)}${vat}`)
  if (f.monthly > 0) lines.push(`Each month: ${gbp(f.monthly)}${vat}, paid by Direct Debit`)
  if (f.full) lines.push(`Up to ${gbp(f.full)} with every option`)
  if (input.quote.valid_until && input.quote.state !== 'accepted') lines.push(`Valid until ${longDate(input.quote.valid_until)}`)
  if (input.publicUrl) lines.push('', `View and accept online: ${input.publicUrl}`)
  return lines.join('\n')
}

export function chosenTitles(quote: PublicQuote, ids: readonly string[]): string[] {
  const set = new Set(ids)
  return quote.items.filter((item) => set.has(item.id)).map((item) => item.title)
}

function attachedNote(proposal: boolean, agreement: string | null): string {
  if (proposal && agreement) return `Your signed proposal and your signed ${agreement}, countersigned by Rob, are attached.`
  if (agreement) return `Your signed ${agreement}, countersigned by Rob, is attached.`
  return 'Your signed copy is attached.'
}

export async function sendSignerConfirmation(input: {
  to: string
  signerName: string
  quote: PublicQuote
  acceptance: PublicQuoteAcceptance
  proposalUrl: string
  pdf?: { filename: string; content: Buffer }
  /** The signed service agreement, attached alongside the proposal. */
  agreement?: { title: string; filename: string; content: Buffer }
  /** Monthly retainer total (incl. VAT) when the client chose monthly lines. */
  monthlyTotal?: number
  /** Where the client sets up the Direct Debit for the monthly lines. */
  directDebitUrl?: string | null
}): Promise<void> {
  if (!resend) {
    console.warn('[proposal] RESEND_API_KEY missing, signer confirmation not sent')
    return
  }
  const first = input.signerName.trim().split(/\s+/)[0] || input.signerName
  const titles = chosenTitles(input.quote, input.acceptance.selected_line_item_ids)
  const company = input.quote.prepared_for.company
  const lines = [
    `Hi ${first},`,
    `Thanks for accepting proposal ${input.quote.quote_number}${company ? ` for ${company}` : ''} on ${longDate(input.acceptance.accepted_at)}.`,
    `You chose: ${titles.join(', ')}.`,
    `Total: ${gbp(input.acceptance.total)}${input.quote.vat_rate > 0 ? ' including VAT' : ''}.`,
    'Rob will be in touch within one working day to agree a start date.',
  ]
  const monthly = input.monthlyTotal && input.monthlyTotal > 0 ? input.monthlyTotal : 0
  const vatNote = input.quote.vat_rate > 0 ? ' including VAT' : ''
  if (monthly > 0) {
    lines[3] =
      input.acceptance.total > 0
        ? `One-off total: ${gbp(input.acceptance.total)}${vatNote}. Then ${gbp(monthly)} a month${vatNote}.`
        : `Monthly total: ${gbp(monthly)}${vatNote}.`
  }
  const ddLine =
    monthly > 0 && input.directDebitUrl
      ? 'The monthly fee is paid by Direct Debit. Set it up in about a minute with the button below, so each month is collected automatically.'
      : null
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;color:${BRAND.body};max-width:580px">
${[lines[0], lines[1], lines[4], ...(ddLine ? [ddLine] : [])].map((line) => `<p style="margin:0 0 12px">${escapeHtml(line)}</p>`).join('\n')}
${quoteCard({
  eyebrow: `Accepted · ${input.quote.quote_number}`,
  amount: monthly > 0 && input.acceptance.total <= 0 ? `${gbp(monthly)} a month` : gbp(input.acceptance.total),
  sub: `${escapeHtml(titles.join(', '))}${monthly > 0 && input.acceptance.total > 0 ? `<br />then ${escapeHtml(gbp(monthly))} a month` : ''}${input.quote.vat_rate > 0 ? '<br />incl. VAT' : ''}`,
  inner: `${ddLine && input.directDebitUrl ? button(input.directDebitUrl, 'Set up Direct Debit') : ''}${button(input.proposalUrl, 'View your proposal')}<p style="margin:0;font-size:12px;color:${BRAND.slate}">Link: ${escapeHtml(input.proposalUrl)}</p>`,
})}
${input.pdf || input.agreement ? `<p style="margin:22px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(attachedNote(Boolean(input.pdf), input.agreement?.title ?? null))}</p>` : ''}
<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}. ${escapeHtml(COMPANY.registered)}, company number ${escapeHtml(COMPANY.number)}.</p>
</div>`

  const attachments = [
    ...(input.pdf ? [{ filename: input.pdf.filename, content: input.pdf.content.toString('base64') }] : []),
    ...(input.agreement ? [{ filename: input.agreement.filename, content: input.agreement.content.toString('base64') }] : []),
  ]
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [input.to],
    replyTo: COMPANY.email,
    subject: `Accepted: ${input.quote.title} (${input.quote.quote_number})`,
    html,
    text: [...lines, ...(ddLine && input.directDebitUrl ? [ddLine, `Set up Direct Debit: ${input.directDebitUrl}`] : []), '', `View your proposal: ${input.proposalUrl}`].join('\n\n'),
    ...(attachments.length > 0 ? { attachments } : {}),
  })
  if (error) console.error('[proposal] signer confirmation failed', error)
}
