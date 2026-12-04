import { NextResponse } from 'next/server'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { invoicePayUrl } from '@/lib/invoices/links'
import { renderInvoiceBundlePdf } from '@/lib/pdf/InvoicePDF'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** PDF download from the client invoice page. Token checked first; same 404 for every failure. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const ctx = await getInvoiceContextByToken(token)
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const buffer = await renderInvoiceBundlePdf(ctx, invoicePayUrl(token))
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${ctx.invoice.invoice_number}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
}
