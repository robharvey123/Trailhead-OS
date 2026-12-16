import { NextRequest, NextResponse } from 'next/server'
import { Readable } from 'node:stream'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { recordAccess } from '@/lib/drive/access'
import { isDriveTarget } from '@/lib/drive/files'
import { downloadDriveFile, existingFolder, fileIsUnder, getDriveFile, isGoogleNative, trashDriveFile } from '@/lib/google/drive'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const maxDuration = 60

async function authorise(request: NextRequest, fileId: string, needDelete: boolean) {
  const { ok, response, supabase, user } = await getAuthenticatedSupabase()
  if (!ok) return { error: response }
  const target = request.nextUrl.searchParams.get('target')
  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!isDriveTarget(target) || !id) return { error: NextResponse.json({ error: 'target and id are required' }, { status: 400 }) }
  const access = await recordAccess(supabase, user.id, target, id)
  if (!access.visible) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  if (needDelete && !access.canDelete) return { error: NextResponse.json({ error: 'You can’t delete files here' }, { status: 403 }) }
  const file = await getDriveFile(fileId)
  if (!file) return { error: NextResponse.json({ error: 'File not found' }, { status: 404 }) }
  const folder = await existingFolder(target, id)
  if (!folder || !(await fileIsUnder(fileId, folder.folderId))) return { error: NextResponse.json({ error: 'File not found' }, { status: 404 }) }
  return { file }
}

// GET ?target&id[&preview=1] → the file's bytes (Google Docs, Sheets and Slides open in Drive instead).
export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const { fileId } = await params
    const res = await authorise(request, fileId, false)
    if ('error' in res) return res.error
    const { file } = res
    if (isGoogleNative(file.mimeType) || file.isFolder) {
      return file.webViewLink ? NextResponse.redirect(file.webViewLink) : NextResponse.json({ error: 'Open this in Drive' }, { status: 400 })
    }
    const stream = await downloadDriveFile(fileId)
    const preview = request.nextUrl.searchParams.get('preview') === '1'
    const disposition = `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        'content-type': file.mimeType,
        'content-disposition': disposition,
        ...(file.size ? { 'content-length': String(file.size) } : {}),
        'cache-control': 'private, no-store',
      },
    })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not open the file' }, { status: 500 })
  }
}

// DELETE ?target&id → moves the file to the Shared Drive's trash (restorable in Drive for 30 days).
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const { fileId } = await params
    const res = await authorise(request, fileId, true)
    if ('error' in res) return res.error
    await trashDriveFile(fileId)
    await createServiceClient().from('engagement_documents').delete().eq('drive_file_id', fileId)
    return NextResponse.json({ trashed: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not delete the file' }, { status: 500 })
  }
}
