import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { recordAccess } from '@/lib/drive/access'
import { isDriveTarget } from '@/lib/drive/files'
import { driveConfigured, ensureFolder, existingFolder, fileIsUnder, getDriveFile, listFolder } from '@/lib/google/drive'

export const dynamic = 'force-dynamic'

// GET ?target=engagement|project|account|contact&id=<uuid>[&folder=<subfolder id>]
// → the record's Drive folder, or a folder inside it, and the files in it.
// Engagements and projects get their folder made here if missing; accounts and
// contacts only on their first upload (folderId null until then).
// { configured: false } when Drive is not set up.
export async function GET(request: NextRequest) {
  try {
    const { ok, response, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return response
    const target = request.nextUrl.searchParams.get('target')
    const id = request.nextUrl.searchParams.get('id') ?? ''
    if (!isDriveTarget(target) || !id) return NextResponse.json({ error: 'target and id are required' }, { status: 400 })

    const access = await recordAccess(supabase, user.id, target, id)
    if (!access.visible) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!driveConfigured()) return NextResponse.json({ configured: false })

    const folder = target === 'account' || target === 'contact' ? await existingFolder(target, id) : await ensureFolder(target, id)
    if (!folder) {
      return NextResponse.json({
        configured: true,
        folderId: null,
        rootFolderId: null,
        folderUrl: null,
        files: [],
        canDelete: access.canDelete,
        viewerEmail: user.email ?? null,
      })
    }
    const sub = request.nextUrl.searchParams.get('folder')
    let listId = folder.folderId
    let listUrl = folder.url
    if (sub && sub !== folder.folderId) {
      const meta = await getDriveFile(sub)
      if (!meta?.isFolder || !(await fileIsUnder(sub, folder.folderId))) return NextResponse.json({ error: 'Folder not found' }, { status: 404 })
      listId = sub
      listUrl = meta.webViewLink ?? folder.url
    }
    const files = await listFolder(listId)
    return NextResponse.json({
      configured: true,
      folderId: listId,
      rootFolderId: folder.folderId,
      folderUrl: listUrl,
      files,
      canDelete: access.canDelete,
      // Drive's embedded viewer picks the Google account by this, so a browser
      // signed in to more than one account still opens the Trailhead one.
      viewerEmail: user.email ?? null,
    })
  } catch (error) {
    console.error('[drive] folder', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not load the Drive folder' }, { status: 500 })
  }
}
