import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { sendEmail, getThreadReplyHeaders } from '@/lib/google/gmail'
import { withMailbox } from '@/lib/google/mailbox-route'

function sanitizeOptionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function handlePOST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) {
    return auth.response
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const to = sanitizeOptionalString(body.to)
  const cc = sanitizeOptionalString(body.cc) ?? undefined
  const bcc = sanitizeOptionalString(body.bcc) ?? undefined
  const subject = sanitizeOptionalString(body.subject)
  const htmlBody = sanitizeOptionalString(body.body)
  const replyToMessageId = sanitizeOptionalString(body.reply_to_message_id) ?? undefined
  const attachments = Array.isArray(body.attachments)
    ? (body.attachments as Array<{ filename: string; contentType: string; dataBase64: string }>)
    : undefined

  if (!to || !subject || !htmlBody) {
    return NextResponse.json(
      { error: 'to, subject, and body are required' },
      { status: 400 }
    )
  }

  const splitAddrs = (s: string | undefined) =>
    (s ?? '').split(',').map((x) => x.trim()).filter(Boolean)

  // For replies (replyToMessageId is a Gmail thread id), resolve the original
  // Message-ID so In-Reply-To/References thread correctly. Best-effort: a failure
  // falls back to threadId-only behaviour rather than blocking the send.
  let inReplyTo: string | undefined
  let references: string | undefined
  if (replyToMessageId) {
    try {
      const h = await getThreadReplyHeaders(replyToMessageId)
      inReplyTo = h.inReplyTo
      references = h.references
    } catch {
      /* non-fatal */
    }
  }

  try {
    const response = await sendEmail({
      to,
      cc,
      bcc,
      subject,
      body: htmlBody,
      replyToMessageId,
      inReplyTo,
      references,
      attachments,
    })

    const messageId = response.data.id ?? null

    const { error: logError } = await auth.supabase.from('email_logs').insert({
      gmail_message_id: messageId,
      gmail_thread_id: response.data.threadId ?? replyToMessageId ?? null,
      account_id: sanitizeOptionalString(body.account_id),
      contact_id: sanitizeOptionalString(body.contact_id),
      enquiry_id: sanitizeOptionalString(body.enquiry_id),
      quote_id: sanitizeOptionalString(body.quote_id),
      direction: 'outbound',
      from_address: auth.user.email ?? '',
      to_addresses: splitAddrs(to),
      cc_addresses: splitAddrs(cc),
      bcc_addresses: splitAddrs(bcc),
      subject,
      snippet: response.text.slice(0, 200),
      body_html: response.html,
      body_text: response.text,
      sent_at: new Date().toISOString(),
    })

    if (logError) {
      throw new Error(logError.message)
    }

    return NextResponse.json({
      success: true,
      message_id: messageId,
      thread_id: response.data.threadId ?? null,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to send email' },
      { status: 500 }
    )
  }
}

export const POST = withMailbox(handlePOST)
