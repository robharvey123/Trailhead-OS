import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { recordAccess } from '@/lib/drive/access'
import { createStagingUpload, isDriveTarget, MAX_DRIVE_UPLOAD_BYTES } from '@/lib/drive/files'
import { driveConfigured } from '@/lib/google/drive'

// POST { target, id, file_name, size } → { path, upload_url }. The browser PUTs
// the bytes to upload_url, then calls /api/drive/uploads/confirm.
export async function POST(request: NextRequest) {
  try {
    const { ok, response, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return response
    const body = (await request.json().catch(() => ({}))) as { target?: unknown; id?: unknown; file_name?: unknown; size?: unknown }
    const id = typeof body.id === 'string' ? body.id : ''
    const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : ''
    if (!isDriveTarget(body.target) || !id || !fileName) return NextResponse.json({ error: 'target, id and file_name are required' }, { status: 400 })
    if (typeof body.size === 'number' && body.size > MAX_DRIVE_UPLOAD_BYTES) return NextResponse.json({ error: 'Files can be up to 50 MB' }, { status: 400 })
    if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive is not set up' }, { status: 409 })

    const access = await recordAccess(supabase, user.id, body.target, id)
    if (!access.visible) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    return NextResponse.json(await createStagingUpload(body.target, id, fileName))
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not start the upload' }, { status: 500 })
  }
}
