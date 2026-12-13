import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { proposalPdfFilename, renderQuotePdf } from '@/lib/pdf/QuotePDF'
import { recordAcceptance } from '@/lib/quotes/accept'
import { chosenTitles, sendSignerConfirmation } from '@/lib/quotes/emails'
import { gbp } from '@/lib/quotes/format'
import { notifyRob, osQuotePath } from '@/lib/quotes/notify'
import { jsonError, limitOrNull, proposalNotFound, readJson, requestMeta } from '@/lib/quotes/proposal-api'
import { getProposalContextByToken } from '@/lib/quotes/public'
import { londonToday } from '@/lib/quotes/projection'
import { createRetainerFromQuote, directDebitUrl } from '@/lib/retainers/data'
import { appOrigin } from '@/lib/site'
import { loadProposalContractSetup, renderProposalContract } from '@/lib/contracts/proposal'
import { cleanSignaturePath, SIGNATURE_MAX_CHARS } from '@/lib/contracts/signature'
import { finalizeSignedContract, insertSignedProposalContract } from '@/lib/contracts/sign'

export const runtime = 'nodejs'

const AcceptBody = z.object({
  signer_name: z.string().trim().min(2, 'Enter your full name').max(120),
  signer_email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  signer_role: z.string().trim().max(120).optional().nullable(),
  selected_line_item_ids: z.array(z.string().max(100)).max(200),
  seen_updated_at: z.string().min(1).max(64),
  confirm: z.literal(true, { message: 'Confirm you are authorised to accept' }),
  /** Present when the proposal carries an agreement: the hash reviewed, the legal details and the signature. */
  contract: z
    .object({
      hash: z.string().regex(/^[0-9a-f]{64}$/, 'Review the agreement again'),
      legal_name: z.string().trim().min(2, 'Enter the business or legal name').max(200),
      company_number: z.string().trim().max(40).optional().nullable(),
      address: z.string().trim().min(5, 'Enter the business address').max(400),
      signature_svg: z.string().max(SIGNATURE_MAX_CHARS),
      agree: z.literal(true, { message: 'Tick to agree to the agreement and to sign electronically' }),
    })
    .optional(),
})

/** A drawn signature makes the body bigger than the usual 10KB cap. */
const ACCEPT_MAX_BYTES = 64 * 1024

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params

  const limited = limitOrNull(request, 'accept', token, 5, 10 * 60 * 1000)
  if (limited) return limited

  const ctx = await getProposalContextByToken(token)
  if (!ctx) return proposalNotFound()

  const body = await readJson(request, AcceptBody, ACCEPT_MAX_BYTES)
  if (!body.ok) return body.response

  const { publicQuote: quote } = ctx
  if (quote.state !== 'open') {
    return jsonError('This proposal can no longer be accepted online.', 409, { state: quote.state })
  }

  // The agreement, when the proposal carries one: the client must sign exactly
  // the text they reviewed, so the hash is checked before anything is written.
  const setup = await loadProposalContractSetup(ctx.quoteId)
  let signing: { rendered: ReturnType<typeof renderProposalContract>['rendered']; hash: string; svg: string } | null = null
  if (setup) {
    const sent = body.data.contract
    if (!sent) return jsonError('Review and sign the agreement to accept this proposal.', 400)
    const svg = cleanSignaturePath(sent.signature_svg)
    if (!svg) return jsonError('Draw your signature in the box before signing.', 400)
    const { rendered, hash } = renderProposalContract(setup, quote, body.data.selected_line_item_ids, {
      legal_name: sent.legal_name,
      company_number: sent.company_number || null,
      address: sent.address,
      email: body.data.signer_email,
      signatory_name: body.data.signer_name,
      signatory_role: body.data.signer_role || null,
    })
    if (hash !== sent.hash) {
      return jsonError('The agreement changed while you were reviewing it. Go back a step to review the latest wording.', 409, { contract_changed: true })
    }
    signing = { rendered, hash, svg }
  }

  const meta = requestMeta(request)
  const result = await recordAcceptance({
    quoteId: ctx.quoteId,
    quote,
    signer: { name: body.data.signer_name, email: body.data.signer_email, role: body.data.signer_role || null },
    selectedIds: body.data.selected_line_item_ids,
    seenUpdatedAt: body.data.seen_updated_at,
    fromStatuses: ['sent', 'draft', 'review'],
    revertStatus: ctx.status,
    ip: meta.ip,
    userAgent: meta.user_agent,
    ...(signing ? { meta: { contract_hash: signing.hash } } : {}),
  })
  if (!result.ok) return jsonError(result.error, result.status, result.state ? { state: result.state } : {})

  const { acceptance, totals } = result
  const company = quote.prepared_for.company ?? 'A client'
  const monthly = totals.monthly.total

  // Monthly lines become a retainer straight away, so the client can set up
  // the Direct Debit from the page they are on. A failure here never undoes
  // the acceptance: Rob can make the retainer from the quote in the OS.
  let retainer: { id: string; token: string } | null = null
  if (monthly > 0) {
    retainer = await createRetainerFromQuote({
      quoteId: ctx.quoteId,
      countedIds: acceptance.selected_line_item_ids,
      signer: { name: body.data.signer_name, email: body.data.signer_email },
      today: londonToday(),
    }).catch((err: unknown) => {
      console.error('[proposal] retainer from acceptance failed', err)
      return null
    })
  }
  const ddUrl = retainer ? directDebitUrl(retainer.token) : null

  // The signed agreement. A failure here never undoes the acceptance: Rob is told and can issue it from the OS.
  let contract: { id: string; contract_number: string } | null = null
  if (setup && signing) {
    contract = await insertSignedProposalContract({
      quoteId: ctx.quoteId,
      templateId: setup.template.id,
      templateSlug: setup.template.slug,
      title: signing.rendered.title,
      rendered: signing.rendered,
      hash: signing.hash,
      settings: setup.settings,
      providerSignedAt: setup.publishedAt ?? new Date().toISOString(),
      engagementId: setup.engagementId,
      accountId: setup.accountId,
      contactId: setup.contactId,
      retainerId: retainer?.id ?? null,
      client: {
        name: body.data.signer_name,
        email: body.data.signer_email,
        role: body.data.signer_role || null,
        svg: signing.svg,
        ip: meta.ip,
        userAgent: meta.user_agent,
      },
      inputs: { selected_line_item_ids: acceptance.selected_line_item_ids, terms: setup.terms, template_updated_at: setup.template.updated_at },
    }).catch((err: unknown) => {
      console.error('[proposal] signed contract insert failed', err)
      return null
    })
  }
  const totalText = monthly > 0 ? (acceptance.total > 0 ? `${gbp(acceptance.total)} plus ${gbp(monthly)} a month` : `${gbp(monthly)} a month`) : gbp(acceptance.total)
  const titles = chosenTitles(quote, acceptance.selected_line_item_ids)
  const paidCount = totals.priced_count

  // Best effort, after the response: a mail or push failure never undoes an acceptance.
  after(async () => {
    await Promise.allSettled([
      notifyRob({
        subject: `${company} accepted ${quote.quote_number}: ${paidCount} ${paidCount === 1 ? 'feature' : 'features'}, ${totalText}`,
        lines: [
          `${acceptance.signer_name}${body.data.signer_role ? ` (${body.data.signer_role})` : ''} accepted ${quote.quote_number}, ${quote.title}.`,
          `Email: ${body.data.signer_email}`,
          `Selected:\n${titles.map((title) => `- ${title}`).join('\n')}`,
          `Total: ${totalText}`,
          ...(contract
            ? [`They signed the ${signing?.rendered.title ?? 'agreement'} (${contract.contract_number}). The signed copy follows in a separate email.`]
            : setup
              ? ['They signed the agreement but it could not be saved. Check the logs and issue it again from Contracts.']
              : []),
          ...(retainer
            ? [`A monthly retainer was created. The first invoice is raised by tomorrow morning's run: pause or edit it in the OS first if anything needs changing.`]
            : monthly > 0
              ? ['The monthly lines could not be turned into a retainer automatically. Create it from the Retainers page.']
              : []),
        ],
        osPath: retainer ? `/retainers/${retainer.id}` : osQuotePath(ctx.quoteId),
        replyTo: body.data.signer_email,
        pushTitle: `${company} accepted ${quote.quote_number}`,
        pushBody: `${paidCount} features, ${totalText}`,
        tag: `quote:${ctx.quoteId}:accepted`,
      }),
      (async () => {
        // The signed copy: rendered from the same projection, with the acceptance block filled in.
        const signedQuote = { ...quote, state: 'accepted' as const, acceptance }
        const [pdf, agreement] = await Promise.all([
          renderQuotePdf({ quote: signedQuote, selectedIds: acceptance.selected_line_item_ids, acceptance }).catch((error: unknown) => {
            console.error('[proposal] signed pdf render failed, sending without attachment', error)
            return null
          }),
          contract
            ? finalizeSignedContract(contract.id, { emailClient: false }).catch((error: unknown) => {
                console.error('[proposal] agreement finalise failed', error)
                return null
              })
            : Promise.resolve(null),
        ])
        await sendSignerConfirmation({
          to: body.data.signer_email,
          signerName: acceptance.signer_name,
          quote: signedQuote,
          acceptance,
          proposalUrl: `${appOrigin()}/proposal/${token}`,
          monthlyTotal: monthly,
          directDebitUrl: ddUrl,
          ...(pdf ? { pdf: { filename: proposalPdfFilename(quote), content: pdf } } : {}),
          ...(agreement?.pdf ? { agreement: { title: signing?.rendered.title ?? 'Agreement', filename: agreement.filename, content: agreement.pdf } } : {}),
        })
      })(),
    ]).then((results) => {
      for (const r of results) if (r.status === 'rejected') console.error('[proposal] post-accept task failed', r.reason)
    })
  })

  return NextResponse.json({ ok: true, acceptance, direct_debit_url: ddUrl, contract_number: contract?.contract_number ?? null })
}
