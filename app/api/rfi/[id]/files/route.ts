import { NextResponse } from 'next/server'
import { zipSync } from 'fflate'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { exportFileBase } from '@/lib/rfi/export'
import { RFI_BUCKET, getRequestDetail, signedDownloadUrls } from '@/lib/rfi/server'
import { supabaseService } from '@/lib/supabase/service'

export const maxDuration = 60

type Params = { params: Promise<{ id: string }> }

/**
 * GET: every upload with a 5-minute signed download URL (served as an
 * attachment). ?zip=1 streams them all as one zip, foldered by section.
 */
export async function GET(request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const detail = await getRequestDetail(id)
    const url = new URL(request.url)

    if (url.searchParams.get('zip') === '1') {
      const itemById = new Map(detail.items.map((i) => [i.id, i]))
      const entries: Record<string, Uint8Array> = {}
      for (const file of detail.files) {
        const { data, error } = await supabaseService.storage.from(RFI_BUCKET).download(file.storage_path)
        if (error || !data) continue
        const item = itemById.get(file.request_item_id)
        const folder = item ? `${item.section_title}/${item.label}`.replace(/[\\:*?"<>|]+/g, '').slice(0, 120) : 'Other'
        let name = `${folder}/${file.original_name.replace(/[\\/:*?"<>|]+/g, '_')}`
        let n = 2
        while (entries[name]) name = `${folder}/${n++}-${file.original_name}`
        entries[name] = new Uint8Array(await data.arrayBuffer())
      }
      const zipped = zipSync(entries, { level: 0 })
      return new Response(Buffer.from(zipped), {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${exportFileBase(detail.request.title)}-files.zip"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const urls = await signedDownloadUrls(detail.files)
    return NextResponse.json({
      files: detail.files.map((f) => ({ ...f, download_url: urls.get(f.id) ?? null })),
    })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not load the files.')
  }
}
