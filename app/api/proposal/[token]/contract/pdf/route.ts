import { contractPdfFilename, signedContractForQuote } from '@/lib/contracts/data'
import { signedContractPdf } from '@/lib/contracts/sign'
import { limitOrNull, proposalNotFound } from '@/lib/quotes/proposal-api'
import { getProposalContextByToken } from '@/lib/quotes/public'

export const runtime = 'nodejs'

/** The signed agreement for an accepted proposal, for the client to download again. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const limited = limitOrNull(request, 'contract-pdf', token, 20, 10 * 60 * 1000)
  if (limited) return limited

  const ctx = await getProposalContextByToken(token)
  if (!ctx) return proposalNotFound()
  const contract = await signedContractForQuote(ctx.quoteId)
  if (!contract) return proposalNotFound()

  const pdf = await signedContractPdf(contract)
  if (!pdf) return proposalNotFound()
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${contractPdfFilename(contract)}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  })
}
