import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { recordAccess } from '@/lib/drive/access'
import { finishStagingUpload, isDriveTarget } from '@/lib/drive/files'

export const maxDuration = 120

// POST { target, id, path, file_name, mime_type } → copies the staged upload into
// the record's Drive folder and returns the Drive file.
export async function POST(request: NextRequest) {
  try {
    const { ok, response, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return response
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof body.id === 'string' ? body.id : ''
    const path = typeof body.path === 'string' ? body.path : ''
    const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : ''
    const intoFolder = typeof body.folder_id === 'string' && body.folder_id ? body.folder_id : null
    const mime = typeof body.mime_type === 'string' && body.mime_type ? body.mime_type : null
    if (!isDriveTarget(body.target) || !id || !path || !fileName) return NextResponse.json({ error: 'target, id, path and file_name are required' }, { status: 400 })

    const access = await recordAccess(supabase, user.id, body.target, id)
    if (!access.visible) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const file = await finishStagingUpload(body.target, id, path, fileName, mime, intoFolder)
    return NextResponse.json({ file }, { status: 201 })
  } catch (error) {
    console.error('[drive] confirm upload', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Upload to Drive failed' }, { status: 500 })
  }
}
