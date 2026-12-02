import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { exportFileBase, toMarkdown, type ExportInput } from '@/lib/rfi/export'
import { renderRfiPdf } from '@/lib/rfi/pdf'
import { getRequestDetail } from '@/lib/rfi/server'

export const maxDuration = 60

/** GET ?format=md (default) or ?format=pdf. Both carry every answered item by section plus filenames. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const detail = await getRequestDetail(id)
    const input: ExportInput = {
      title: detail.request.title,
      accountName: detail.account?.name ?? detail.request.client_name ?? detail.request.recipient_name ?? 'Client',
      recipientName: detail.request.recipient_name,
      submittedAt: detail.request.submitted_at,
      items: detail.items,
      responses: detail.responses,
      files: detail.files,
    }
    const base = exportFileBase(detail.request.title)
    if (new URL(request.url).searchParams.get('format') === 'pdf') {
      const pdf = await renderRfiPdf(input)
      return new Response(new Uint8Array(pdf), {
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${base}.pdf"`, 'Cache-Control': 'no-store' },
      })
    }
    return new Response(toMarkdown(input), {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${base}.md"`, 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not build the export.')
  }
}
