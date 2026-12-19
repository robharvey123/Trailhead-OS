import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getAttachmentBytes } from '@/lib/google/gmail'
import type { EmailAttachmentMeta } from '@/lib/types'
import { withMailbox } from '@/lib/google/mailbox-route'

// Gmail caps attachments at 25MB; guard a little above that.
const MAX_BYTES = 26 * 1024 * 1024

// Types a browser can show in a tab without running anything of the sender's.
// SVG and HTML are left out on purpose: they can carry script.
const INLINE_TYPES = /^(application\/pdf|image\/(png|jpe?g|gif|webp|heic|heif)|text\/plain)$/i

async function handleGET(
  request: NextRequest,
  { params }: { params: Promise<{ messageId: string; attachmentId: string }> }
) {
  try {
    const { ok, response: authResponse, supabase } = await getAuthenticatedSupabase()
    if (!ok) return authResponse

    const { messageId, attachmentId } = await params

    // Validate the message is one of ours and pull the stored metadata (filename,
    // mime, size) — this is the ownership check as well as the source of the name.
    const { data: row } = await supabase
      .from('email_logs')
      .select('attachments')
      .eq('gmail_message_id', messageId)
      .maybeSingle<{ attachments: EmailAttachmentMeta[] | null }>()

    if (!row) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
    const meta = (row.attachments ?? []).find((a) => a.attachment_id === attachmentId)
    if (!meta) return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })
    if (meta.size_bytes > MAX_BYTES) return NextResponse.json({ error: 'Attachment too large' }, { status: 413 })

    const bytes = await getAttachmentBytes(messageId, attachmentId)
    const safeName = meta.filename.replace(/["\\\r\n]/g, '_')
    // ?inline=1 opens PDFs and pictures in a browser tab instead of downloading.
    const inline = request.nextUrl.searchParams.get('inline') === '1' && INLINE_TYPES.test(meta.mime_type || '')

    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': meta.mime_type || 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
        'Content-Length': String(bytes.length),
        'X-Content-Type-Options': 'nosniff',
        // No CSP sandbox here: Chrome refuses to render a PDF under one. nosniff
        // keeps the browser to the declared (allow-listed) type.
        ...(inline ? { 'Cache-Control': 'private, max-age=300' } : {}),
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch attachment'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export const GET = withMailbox(handleGET)
