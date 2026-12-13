import { contractPdfFilename, loadContractByToken } from '@/lib/contracts/data'
import { pdfInputFor, signedContractPdf } from '@/lib/contracts/sign'
import { renderContractPdf } from '@/lib/pdf/ContractPDF'
import { limitOrNull, proposalNotFound } from '@/lib/quotes/proposal-api'

export const runtime = 'nodejs'

/** The client's copy: signed once signed, otherwise the issued text marked as not yet signed. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const limited = limitOrNull(request, 'contract-pdf', token, 20, 10 * 60 * 1000)
  if (limited) return limited
  const contract = await loadContractByToken(token)
  if (!contract || contract.status === 'void') return proposalNotFound()

  let pdf: Buffer | null
  if (contract.status === 'signed') pdf = await signedContractPdf(contract)
  else {
    const input = await pdfInputFor(contract)
    pdf = input ? await renderContractPdf({ ...input, preview: true, signUrl: null }) : null
  }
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
