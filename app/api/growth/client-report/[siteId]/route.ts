import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { loadClientReport, renderClientReportPdf } from '@/lib/growth/client-report'
import { clientReportFilename } from '@/lib/growth/client-report-data'

export const maxDuration = 60

/** Client-facing Google search report PDF for one site (last 28 days).
 *  ?download=1 saves the file; otherwise it opens in the browser. */
export async function GET(request: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  const { siteId } = await params
  const download = new URL(request.url).searchParams.get('download') === '1'
  try {
    const report = await loadClientReport(auth.supabase as unknown as SupabaseClient, siteId)
    const buffer = await renderClientReportPdf(report)
    const filename = clientReportFilename(report.siteName)
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to build the report'
    return NextResponse.json({ error: message }, { status: message === 'Site not found' ? 404 : 500 })
  }
}
