import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { recordEngagementDriveDoc } from '@/lib/drive/files'
import { driveConfigured, ensureFolder, uploadToFolder } from '@/lib/google/drive'
import { renderContractPdf, type ContractPdfInput } from '@/lib/pdf/ContractPDF'
import { appOrigin } from '@/lib/site'
import { supabaseService } from '@/lib/supabase/service'
import { CONTRACTS_BUCKET, contractPdfFilename, getContractSettings, loadContract, logContractEvent, sha256 } from './data'
import { contractDate } from './render'
import type { ContractEvent, ContractRecord, ContractSettings, RenderedContract } from './types'

/**
 * Signing and what happens after: freeze the text, stamp both signatures,
 * render the signed PDF with its certificate, keep it in storage, file it to
 * Drive under the engagement (or account), and email it to both sides.
 */

if (typeof window !== 'undefined') {
  throw new Error('lib/contracts/sign.ts is server-only')
}

export interface ClientSignature {
  name: string
  email: string
  role: string | null
  svg: string | null
  ip: string | null
  userAgent: string | null
}

/** Rob's stored signature as applied to an agreement. Null when none is saved: the name is printed instead. */
export function providerSignature(settings: ContractSettings) {
  return { name: settings.signatory_name, title: settings.signatory_title, svg: settings.signature_svg }
}

/**
 * Proposal flow: one insert of an already-signed agreement. Called after the
 * quote acceptance is recorded, with the text and hash the client reviewed.
 */
export async function insertSignedProposalContract(input: {
  quoteId: string
  templateId: string
  templateSlug: string
  title: string
  rendered: RenderedContract
  hash: string
  settings: ContractSettings
  /** When Rob's signature counts as applied: the proposal's publish time. */
  providerSignedAt: string
  engagementId: string | null
  accountId: string | null
  contactId: string | null
  retainerId: string | null
  client: ClientSignature
  inputs: Record<string, unknown>
}): Promise<{ id: string; contract_number: string } | null> {
  const now = new Date().toISOString()
  const provider = providerSignature(input.settings)
  const row = {
    status: 'signed',
    title: input.title,
    template_id: input.templateId,
    template_slug: input.templateSlug,
    quote_id: input.quoteId,
    retainer_id: input.retainerId,
    engagement_id: input.engagementId,
    account_id: input.accountId,
    contact_id: input.contactId,
    inputs: input.inputs,
    rendered: input.rendered,
    document_hash: input.hash,
    issued_at: input.providerSignedAt,
    provider_signed_name: provider.name,
    provider_signed_title: provider.title,
    provider_signature_svg: provider.svg,
    provider_signed_at: input.providerSignedAt,
    client_signed_name: input.client.name,
    client_signed_email: input.client.email,
    client_signed_role: input.client.role,
    client_signature_svg: input.client.svg,
    client_signed_at: now,
    client_ip: input.client.ip,
    client_user_agent: input.client.userAgent,
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabaseService.from('contracts').insert(row).select('id, contract_number').single()
    if (!error && data) {
      const id = data.id as string
      const meta = { contract_number: data.contract_number, quote_id: input.quoteId, document_hash: input.hash }
      await logContractEvent(id, 'issued', { ...meta, via: 'proposal' }, {})
      await logContractEvent(id, 'provider_signed', { name: provider.name, pre_authorised: true, at: input.providerSignedAt })
      await logContractEvent(
        id,
        'client_signed',
        { name: input.client.name, email: input.client.email, role: input.client.role, drawn: Boolean(input.client.svg), ...meta },
        { ip: input.client.ip, user_agent: input.client.userAgent }
      )
      return { id, contract_number: data.contract_number as string }
    }
    console.error('[contracts] signed contract insert failed', attempt, error?.message)
  }
  return null
}

async function contractEvents(id: string): Promise<ContractEvent[]> {
  const { data } = await supabaseService.from('contract_events').select('id, contract_id, type, meta, ip, user_agent, created_at').eq('contract_id', id).order('created_at')
  return (data ?? []) as ContractEvent[]
}

export async function pdfInputFor(contract: ContractRecord, events?: ContractEvent[]): Promise<ContractPdfInput | null> {
  if (!contract.rendered) return null
  const signed = contract.status === 'signed'
  return {
    doc: contract.rendered,
    number: contract.contract_number,
    hash: contract.document_hash,
    provider: contract.provider_signed_at
      ? {
          name: contract.provider_signed_name ?? '',
          role: contract.provider_signed_title,
          email: contract.rendered.provider.email,
          svg: contract.provider_signature_svg,
          signed_at: contract.provider_signed_at,
        }
      : null,
    client: contract.client_signed_at
      ? {
          name: contract.client_signed_name ?? '',
          role: contract.client_signed_role,
          email: contract.client_signed_email,
          svg: contract.client_signature_svg,
          signed_at: contract.client_signed_at,
          ip: contract.client_ip,
          user_agent: contract.client_user_agent,
        }
      : null,
    events: events ?? (signed ? await contractEvents(contract.id) : []),
    preview: !signed,
    signUrl: !signed && contract.public_token ? contractSignUrl(contract.public_token) : null,
  }
}

export function contractSignUrl(token: string): string {
  return `${appOrigin()}/contract/${token}`
}

/** The signed PDF: from storage when it is there, otherwise rendered from the frozen record. */
export async function signedContractPdf(contract: ContractRecord): Promise<Buffer | null> {
  if (contract.signed_pdf_path) {
    const { data } = await supabaseService.storage.from(CONTRACTS_BUCKET).download(contract.signed_pdf_path)
    if (data) return Buffer.from(await data.arrayBuffer())
  }
  const input = await pdfInputFor(contract)
  return input ? renderContractPdf(input) : null
}

export interface FinalizeResult {
  pdf: Buffer | null
  filename: string
}

/**
 * After a signature: render, store and file the signed PDF, and email Rob.
 * The client's copy goes by email from the caller (proposal flow, alongside
 * the acceptance confirmation) or here (standalone, emailClient true).
 * Best effort throughout: every step logs and carries on.
 */
export async function finalizeSignedContract(contractId: string, options: { emailClient: boolean }): Promise<FinalizeResult> {
  const contract = await loadContract(contractId)
  const filename = contract ? contractPdfFilename(contract) : 'Trailhead-Agreement.pdf'
  if (!contract || contract.status !== 'signed') return { pdf: null, filename }

  const input = await pdfInputFor(contract)
  const pdf = input ? await renderContractPdf(input).catch((err: unknown) => (console.error('[contracts] pdf render failed', err), null)) : null
  if (!pdf) return { pdf: null, filename }

  // Storage.
  const path = `${contract.id}/${filename}`
  const { error: upError } = await supabaseService.storage.from(CONTRACTS_BUCKET).upload(path, pdf, { contentType: 'application/pdf', upsert: true })
  if (upError) console.error('[contracts] storage upload failed', upError.message)
  else {
    const digest = sha256(pdf)
    await supabaseService.from('contracts').update({ signed_pdf_path: path, signed_pdf_sha256: digest }).eq('id', contract.id)
    await logContractEvent(contract.id, 'pdf_stored', { path, sha256: digest })
  }

  // Drive: always filed, under the engagement folder, else the client's account folder.
  if (driveConfigured()) await fileContractToDrive(contract, pdf, filename).catch((err: unknown) => console.error('[contracts] drive filing failed', err))

  await Promise.allSettled([
    emailRobSignedCopy(contract, pdf, filename),
    options.emailClient ? emailClientSignedCopy(contract, pdf, filename) : Promise.resolve(),
  ])
  return { pdf, filename }
}

async function emailRobSignedCopy(contract: ContractRecord, pdf: Buffer, filename: string): Promise<void> {
  if (!resend) return
  const to = process.env.NOTIFICATION_EMAIL || COMPANY.email
  const client = contract.rendered?.client.legal_name ?? 'The client'
  const url = `${appOrigin()}/contracts/${contract.id}`
  const lines = [
    `${client} signed ${contract.title} (${contract.contract_number}).`,
    `Signed by ${contract.client_signed_name}${contract.client_signed_role ? `, ${contract.client_signed_role}` : ''}, ${contract.client_signed_email ?? ''}, on ${contract.client_signed_at ? contractDate(contract.client_signed_at.slice(0, 10)) : ''}.`,
    'The signed copy with its signing certificate is attached, stored in the OS and filed to Google Drive.',
  ]
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    ...(contract.client_signed_email ? { replyTo: contract.client_signed_email } : {}),
    subject: `Signed: ${contract.title} with ${client} (${contract.contract_number})`,
    html: `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.5;max-width:560px;color:${BRAND.body}">${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l)}</p>`).join('')}<p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="color:${BRAND.blueInk}">Open in Trailhead OS</a></p></div>`,
    text: [...lines, '', url].join('\n'),
    attachments: [{ filename, content: pdf.toString('base64') }],
  })
  if (error) console.error('[contracts] Rob copy failed', error)
  else await logContractEvent(contract.id, 'emailed', { to: 'provider' })
}

/** Standalone flow only. The proposal flow attaches the agreement to its acceptance confirmation instead. */
async function emailClientSignedCopy(contract: ContractRecord, pdf: Buffer, filename: string): Promise<void> {
  if (!resend || !contract.client_signed_email) return
  const first = (contract.client_signed_name ?? '').trim().split(/\s+/)[0] || 'there'
  const lines = [
    `Hi ${first},`,
    `Thanks for signing the ${contract.title} (${contract.contract_number}). Your signed copy, countersigned by ${contract.provider_signed_name ?? 'Rob Harvey'} for ${contract.rendered?.provider.legal_name ?? COMPANY.name}, is attached for your records.`,
    'If anything in it needs a conversation, just reply to this email.',
  ]
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [contract.client_signed_email],
    replyTo: COMPANY.email,
    subject: `Signed: ${contract.title} (${contract.contract_number})`,
    html: `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.55;max-width:580px;color:${BRAND.body}">${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l)}</p>`).join('')}<p style="margin:24px 0 0;font-size:12px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}. ${escapeHtml(COMPANY.registered)}, company number ${escapeHtml(COMPANY.number)}.</p></div>`,
    text: lines.join('\n\n'),
    attachments: [{ filename, content: pdf.toString('base64') }],
  })
  if (error) console.error('[contracts] client copy failed', error)
  else await logContractEvent(contract.id, 'emailed', { to: 'client' })
}

export async function loadSettingsForSigning(): Promise<ContractSettings> {
  return getContractSettings()
}

/**
 * File the signed PDF in Google Drive. Creates the engagement (or account)
 * folder if it does not exist yet, so a signed agreement always lands in Drive
 * when the client is known. Returns the Drive link, or null when there is no
 * engagement or account to file under.
 */
export async function fileContractToDrive(contract: ContractRecord, pdf: Buffer, filename: string): Promise<string | null> {
  const engagementFolder = contract.engagement_id ? await ensureFolder('engagement', contract.engagement_id).catch(() => null) : null
  const folder = engagementFolder ?? (contract.account_id ? await ensureFolder('account', contract.account_id) : null)
  if (!folder) return null
  const file = await uploadToFolder(folder.folderId, filename, 'application/pdf', pdf)
  // Shows on the engagement's Documents tab as well.
  if (engagementFolder && contract.engagement_id) {
    await recordEngagementDriveDoc(contract.engagement_id, file, `${contract.title} (${contract.contract_number}), signed`).catch((err: unknown) =>
      console.error('[contracts] engagement document record failed', err)
    )
  }
  await supabaseService.from('contracts').update({ drive_file_id: file.id, drive_web_url: file.webViewLink ?? null }).eq('id', contract.id)
  await logContractEvent(contract.id, 'drive_filed', { file_id: file.id, folder_id: folder.folderId })
  return file.webViewLink ?? folder.url
}
