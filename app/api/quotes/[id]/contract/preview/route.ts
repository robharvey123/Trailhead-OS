import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { loadProposalContractSetup, renderProposalContract } from '@/lib/contracts/proposal'
import { renderContractPdf } from '@/lib/pdf/ContractPDF'
import { canReadQuote } from '@/lib/quotes/os-access'
import { getPublicQuoteById } from '@/lib/quotes/public'
import { defaultSelection } from '@/lib/quotes/selection'

export const runtime = 'nodejs'
export const maxDuration = 30

/**
 * The agreement as the client will see it, with the default selection and the
 * client details prefilled from the account. Rob's signature is shown; the
 * client's block is empty. Marked as a preview.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!(await canReadQuote(auth.supabase, id))) return NextResponse.json({ error: 'Quote not found' }, { status: 404 })

  const [ctx, setup] = await Promise.all([getPublicQuoteById(id), loadProposalContractSetup(id)])
  if (!ctx || !setup) return NextResponse.json({ error: 'This quote has no agreement attached.' }, { status: 404 })

  const quote = ctx.publicQuote
  const { rendered, hash } = renderProposalContract(setup, quote, defaultSelection(quote.items), {
    legal_name: setup.prefill.legal_name || quote.prepared_for.company || 'Client name',
    company_number: setup.prefill.company_number || null,
    address: setup.prefill.address || null,
    email: setup.prefill.email,
    signatory_name: 'To be completed by the client',
    signatory_role: null,
  })
  const pdf = await renderContractPdf({
    doc: rendered,
    number: null,
    hash,
    provider: { name: setup.settings.signatory_name, role: setup.settings.signatory_title, email: null, svg: setup.settings.signature_svg, signed_at: new Date().toISOString() },
    client: null,
    preview: true,
  })
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="Agreement-preview-${quote.quote_number}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
