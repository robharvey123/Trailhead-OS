import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { formatMoney } from '@/lib/money'
import { supabaseService } from '@/lib/supabase/service'
import { directDebitUrl, ensureRetainerToken, monthlyTotals, type RetainerWithLines } from './data'
import { ordinal } from './schedule'

/** Email the client their Direct Debit setup link. Returns who it went to. */
export async function sendDirectDebitSetupEmail(retainer: RetainerWithLines, toOverride?: string | null): Promise<string> {
  if (!resend) throw new Error('RESEND_API_KEY is not configured.')
  let to = toOverride?.trim() || retainer.signer_email
  let name = retainer.signer_name
  if (!to && retainer.contact_id) {
    const { data } = await supabaseService.from('contacts').select('name, email').eq('id', retainer.contact_id).maybeSingle()
    to = (data?.email as string | null) ?? null
    name = name ?? ((data?.name as string | null) ?? null)
  }
  if (!to) throw new Error('No email address for this client. Add one to the contact first.')

  const url = directDebitUrl(await ensureRetainerToken(retainer.id))
  const total = monthlyTotals(retainer.lines, retainer.vat_rate).total
  const first = name?.trim().split(/\s+/)[0] || 'there'
  const lines = [
    `Hi ${first},`,
    `${retainer.title} is billed monthly: ${formatMoney(total, 'GBP')} a month${retainer.vat_rate > 0 ? ' including VAT' : ''}, invoiced on the ${ordinal(retainer.billing_day)}.`,
    'Please set up the Direct Debit with the link below. It takes about a minute and each invoice is then collected automatically. You can cancel it at any time through your bank.',
    'Thanks,\nRob',
  ]
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;color:${BRAND.body};max-width:580px">
${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l).replaceAll('\n', '<br />')}</p>`).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px">
  <tr><td style="border-radius:999px;background:${BRAND.navy}">
    <a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 28px;font-weight:600;font-size:15px;color:${BRAND.paper};text-decoration:none;border-radius:999px">Set up Direct Debit</a>
  </td></tr>
</table>
<p style="margin:0;font-size:12px;color:${BRAND.slate}">Link: ${escapeHtml(url)}</p>
<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}. ${escapeHtml(COMPANY.registered)}, company number ${escapeHtml(COMPANY.number)}.</p>
</div>`
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    replyTo: COMPANY.email,
    subject: `Set up your Direct Debit: ${retainer.title}`,
    html,
    text: [...lines, '', `Set up Direct Debit: ${url}`].join('\n\n'),
  })
  if (error) throw new Error(error.message || 'Failed to send email.')
  return to
}
