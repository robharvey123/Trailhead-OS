import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ClientDetailsBody, toClientDetails } from '@/lib/contracts/client-details'
import { loadProposalContractSetup, renderProposalContract } from '@/lib/contracts/proposal'
import { jsonError, limitOrNull, proposalNotFound, readJson } from '@/lib/quotes/proposal-api'
import { getProposalContextByToken } from '@/lib/quotes/public'

export const runtime = 'nodejs'

const Body = ClientDetailsBody.extend({
  selected_line_item_ids: z.array(z.string().max(100)).max(200),
})

/**
 * Render the agreement the client is about to sign, for their selection and
 * details, with the hash they will sign against. Nothing is stored here.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const limited = limitOrNull(request, 'contract', token, 30, 10 * 60 * 1000)
  if (limited) return limited

  const ctx = await getProposalContextByToken(token)
  if (!ctx) return proposalNotFound()
  if (ctx.publicQuote.state !== 'open') return jsonError('This proposal can no longer be accepted online.', 409, { state: ctx.publicQuote.state })

  const body = await readJson(request, Body)
  if (!body.ok) return body.response

  const setup = await loadProposalContractSetup(ctx.quoteId)
  if (!setup) return jsonError('This proposal has no agreement to sign.', 404)

  const { rendered, hash } = renderProposalContract(setup, ctx.publicQuote, body.data.selected_line_item_ids, toClientDetails(body.data))
  return NextResponse.json({
    ok: true,
    hash,
    contract: rendered,
    provider_signature: { name: setup.settings.signatory_name, title: setup.settings.signatory_title, svg: setup.settings.signature_svg },
  })
}
