import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getAttachmentBytes } from '@/lib/google/gmail'
import { withMailbox } from '@/lib/google/mailbox-route'
import { recordAccess } from '@/lib/drive/access'
import { isDriveTarget, MAX_DRIVE_UPLOAD_BYTES, recordEngagementDriveDoc } from '@/lib/drive/files'
import { driveConfigured, ensureFolder, ensureSubfolder, fileIsUnder, folderUrl, uploadToFolder } from '@/lib/google/drive'
import type { EmailAttachmentMeta } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST { target, id, folder?, new_folder? } → copy one email attachment into
 * a record's Google Drive folder (or a folder inside it, or a new subfolder
 * made there). The bytes go Gmail → server → Drive, so nothing passes through
 * the browser and the 4.5 MB request cap doesn't apply.
 */
async function handlePOST(
  request: NextRequest,
  { params }: { params: Promise<{ messageId: string; attachmentId: string }> }
) {
  try {
    const { ok, response, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return response
    if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive isn’t set up yet (Settings, Integrations).' }, { status: 409 })

    const { messageId, attachmentId } = await params
    const body = (await request.json().catch(() => ({}))) as {
      target?: unknown
      id?: unknown
      folder?: unknown
      new_folder?: unknown
    }
    const target = body.target
    const id = typeof body.id === 'string' ? body.id : ''
    if (!isDriveTarget(target) || !id) return NextResponse.json({ error: 'Pick a folder first' }, { status: 400 })

    // The message must be one the caller can read (RLS), which is also where the
    // filename and type come from.
    const { data: row } = await supabase
      .from('email_logs')
      .select('attachments')
      .eq('gmail_message_id', messageId)
      .limit(1)
      .maybeSingle<{ attachments: EmailAttachmentMeta[] | null }>()
    if (!row) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    const meta = (row.attachments ?? []).find((a) => a.attachment_id === attachmentId)
    if (!meta) return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })
    if (meta.size_bytes > MAX_DRIVE_UPLOAD_BYTES) return NextResponse.json({ error: 'That file is over 50 MB' }, { status: 413 })

    const access = await recordAccess(supabase, user.id, target, id)
    if (!access.visible) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const record = await ensureFolder(target, id)
    let folderId = record.folderId
    const sub = typeof body.folder === 'string' && body.folder ? body.folder : null
    if (sub && sub !== record.folderId) {
      if (!(await fileIsUnder(sub, record.folderId))) return NextResponse.json({ error: 'That folder does not belong to this record' }, { status: 400 })
      folderId = sub
    }
    if (typeof body.new_folder === 'string' && body.new_folder.trim()) {
      folderId = (await ensureSubfolder(folderId, body.new_folder)).id
    }

    const bytes = await getAttachmentBytes(messageId, attachmentId)
    if (bytes.length === 0) return NextResponse.json({ error: 'The attachment is empty' }, { status: 400 })
    const file = await uploadToFolder(folderId, meta.filename, meta.mime_type, bytes)
    if (target === 'engagement') await recordEngagementDriveDoc(id, file).catch(() => {})

    return NextResponse.json({ file, folderId, folderUrl: folderUrl(folderId) })
  } catch (error) {
    console.error('[gmail] attachment to drive', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save to Drive' }, { status: 500 })
  }
}

export const POST = withMailbox(handlePOST)
