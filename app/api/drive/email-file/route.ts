import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { EMAIL_ATTACHMENT_LIMIT_BYTES, formatMb } from '@/lib/email/attachment-limits'
import { driveConfigured, driveFileForEmail, getDriveFile, isGoogleNative, shareDriveFileByLink } from '@/lib/google/drive'

export const maxDuration = 60

// POST { fileId, mode: 'attach' | 'link' }
//   attach → { filename, contentType, dataBase64, size } for the compose window's
//            attachment list (Docs/Slides as PDF, Sheets as Excel). 413 with
//            { tooLarge: true } when it would not fit in one email.
//   link   → { url, name }: the file is set to "anyone with the link can view".
// Only files inside the Trailhead Shared Drive.
export async function POST(request: Request) {
  try {
    const { ok, response } = await getAuthenticatedSupabase()
    if (!ok) return response
    if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive is not set up' }, { status: 400 })

    const body = (await request.json().catch(() => ({}))) as { fileId?: unknown; mode?: unknown }
    const fileId = typeof body.fileId === 'string' ? body.fileId.trim() : ''
    const mode = body.mode === 'link' ? 'link' : body.mode === 'attach' ? 'attach' : null
    if (!fileId || !mode) return NextResponse.json({ error: 'fileId and mode are required' }, { status: 400 })

    const file = await getDriveFile(fileId)
    if (!file || file.isFolder) return NextResponse.json({ error: 'File not found' }, { status: 404 })

    if (mode === 'link') {
      const url = await shareDriveFileByLink(file)
      return NextResponse.json({ url, name: file.name })
    }

    const tooLarge = (size: number) =>
      NextResponse.json(
        { error: `${file.name} is ${formatMb(size)}, over the ${formatMb(EMAIL_ATTACHMENT_LIMIT_BYTES)} an email can carry. Send it as a link instead.`, tooLarge: true, size },
        { status: 413 }
      )
    if (!isGoogleNative(file.mimeType) && file.size && file.size > EMAIL_ATTACHMENT_LIMIT_BYTES) return tooLarge(file.size)

    const out = await driveFileForEmail(file)
    if (out.bytes.length > EMAIL_ATTACHMENT_LIMIT_BYTES) return tooLarge(out.bytes.length)
    return NextResponse.json({
      filename: out.filename,
      contentType: out.contentType,
      dataBase64: out.bytes.toString('base64'),
      size: out.bytes.length,
    })
  } catch (error) {
    console.error('[drive] email file', error)
    const message = error instanceof Error ? error.message : 'Could not get the file from Drive'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
