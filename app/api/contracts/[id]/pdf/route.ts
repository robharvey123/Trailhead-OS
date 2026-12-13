import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { contractPdfFilename, getContractSettings, loadContract } from '@/lib/contracts/data'
import { renderDraft } from '@/lib/contracts/issue'
import { pdfInputFor, signedContractPdf } from '@/lib/contracts/sign'
import { renderContractPdf } from '@/lib/pdf/ContractPDF'

export const runtime = 'nodejs'
export const maxDuration = 30

/** OS download: the stored signed copy, or a preview for a draft or issued agreement. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const contract = await loadContract(id, auth.supabase).catch(() => null)
  if (!contract) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })

  let pdf: Buffer | null = null
  if (contract.status === 'signed') {
    pdf = await signedContractPdf(contract)
  } else if (contract.status === 'draft') {
    const doc = await renderDraft(contract)
    if (doc) {
      const settings = await getContractSettings()
      pdf = await renderContractPdf({
        doc,
        number: contract.contract_number,
        hash: null,
        provider: { name: settings.signatory_name, role: settings.signatory_title, email: null, svg: settings.signature_svg, signed_at: new Date().toISOString() },
        client: null,
        preview: true,
      })
    }
  } else {
    const input = await pdfInputFor(contract)
    pdf = input ? await renderContractPdf({ ...input, preview: true }) : null
  }
  if (!pdf) return NextResponse.json({ error: 'Could not render the agreement' }, { status: 500 })
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${contract.status === 'signed' ? 'attachment' : 'inline'}; filename="${contractPdfFilename(contract)}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
