import { randomBytes } from 'node:crypto'
import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { supabaseService } from '@/lib/supabase/service'
import { getContractSettings, getTemplate, hashContract, loadContract, logContractEvent, providerParty } from './data'
import { contractSignUrl, providerSignature } from './sign'
import { readStoredInputs, renderStandalone } from './standalone'
import type { ContractRecord, RenderedContract } from './types'

/**
 * Standalone agreements: the live render of a draft, issuing (freeze the
 * text, apply Rob's signature, mint the signing link) and the email that
 * sends the link.
 */

if (typeof window !== 'undefined') {
  throw new Error('lib/contracts/issue.ts is server-only')
}

/** A draft rendered against the current template. Issued and signed contracts use their frozen text instead. */
export async function renderDraft(contract: ContractRecord): Promise<RenderedContract | null> {
  if (contract.rendered && contract.status !== 'draft') return contract.rendered
  if (!contract.template_id) return null
  const template = await getTemplate(contract.template_id)
  if (!template) return null
  const settings = await getContractSettings()
  const provider = await providerParty(settings)
  return renderStandalone(template, provider, readStoredInputs(contract.inputs), contract.contract_number)
}

export type IssueResult = { ok: true; token: string; url: string } | { ok: false; status: number; error: string }

export async function issueContract(id: string): Promise<IssueResult> {
  const contract = await loadContract(id)
  if (!contract) return { ok: false, status: 404, error: 'Agreement not found' }
  if (contract.status !== 'draft') return { ok: false, status: 409, error: 'Only a draft can be issued.' }
  const rendered = await renderDraft(contract)
  if (!rendered) return { ok: false, status: 400, error: 'The template for this agreement no longer exists.' }
  if (rendered.missing.length > 0) return { ok: false, status: 400, error: `Fill in or remove these placeholders first: ${rendered.missing.join(', ')}.` }
  const inputs = readStoredInputs(contract.inputs)
  if (!inputs.client.email) return { ok: false, status: 400, error: 'Add the email of the person signing for the client.' }

  const settings = await getContractSettings()
  const provider = providerSignature(settings)
  const token = randomBytes(32).toString('base64url')
  const now = new Date().toISOString()
  const hash = hashContract(rendered)

  const { data, error } = await supabaseService
    .from('contracts')
    .update({
      status: 'issued',
      title: rendered.title,
      rendered,
      document_hash: hash,
      public_token: token,
      issued_at: now,
      provider_signed_name: provider.name,
      provider_signed_title: provider.title,
      provider_signature_svg: provider.svg,
      provider_signed_at: now,
    })
    .eq('id', id)
    .eq('status', 'draft')
    .select('id')
  if (error) return { ok: false, status: 500, error: error.message }
  if (!data || data.length !== 1) return { ok: false, status: 409, error: 'This agreement changed. Refresh and try again.' }

  await logContractEvent(id, 'issued', { document_hash: hash, via: 'standalone' })
  await logContractEvent(id, 'provider_signed', { name: provider.name, pre_authorised: true, at: now })
  return { ok: true, token, url: contractSignUrl(token) }
}

export async function emailSigningLink(contractId: string, message: string | null): Promise<{ ok: boolean; error?: string }> {
  const contract = await loadContract(contractId)
  if (!contract || contract.status !== 'issued' || !contract.public_token || !contract.rendered) return { ok: false, error: 'Issue the agreement first.' }
  const to = contract.rendered.client.email
  if (!to) return { ok: false, error: 'The agreement has no client email.' }
  if (!resend) return { ok: false, error: 'Email is not configured (RESEND_API_KEY).' }

  const url = contractSignUrl(contract.public_token)
  const first = (contract.rendered.client.signatory_name ?? '').trim().split(/\s+/)[0] || 'there'
  const lines = [
    `Hi ${first},`,
    message?.trim() ||
      `Here is the ${contract.title} between ${contract.rendered.provider.legal_name} and ${contract.rendered.client.legal_name}. I have already signed it. Please read it and sign online, it takes a couple of minutes.`,
  ]
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;max-width:580px;color:${BRAND.body}">
${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l).replaceAll('\n', '<br />')}</p>`).join('')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px"><tr><td style="border-radius:999px;background:${BRAND.navy}">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 28px;font-weight:600;font-size:15px;color:${BRAND.paper};text-decoration:none;border-radius:999px">Review and sign</a>
</td></tr></table>
<p style="margin:0;font-size:12px;color:${BRAND.slate}">Link: ${escapeHtml(url)}</p>
<p style="margin:24px 0 0">Rob Harvey<br />${escapeHtml(COMPANY.name)}</p>
<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}. ${escapeHtml(COMPANY.registered)}, company number ${escapeHtml(COMPANY.number)}.</p>
</div>`
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    replyTo: COMPANY.email,
    subject: `Please sign: ${contract.title} (${contract.contract_number})`,
    html,
    text: [...lines, '', `Review and sign: ${url}`, '', 'Rob Harvey', COMPANY.name].join('\n'),
  })
  if (error) return { ok: false, error: 'The email could not be sent.' }
  await logContractEvent(contractId, 'emailed', { to: 'client', kind: 'signing_link' })
  return { ok: true }
}
