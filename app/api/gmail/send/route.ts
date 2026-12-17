import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { sendEmail, getThreadReplyHeaders, getSentAttachments } from '@/lib/google/gmail'
import { withMailbox } from '@/lib/google/mailbox-route'
import { linkOutboundEmail } from '@/lib/google/link-outbound'
import { insertEmailLog, newTrackingToken, requestIp, trackingFields, wantsTracking } from '@/lib/email/tracking'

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

  // Open tracking is on unless the composer turned it off for this email.
  const trackingToken = wantsTracking(body.track) ? newTrackingToken() : undefined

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
      trackingToken,
    })

    const messageId = response.data.id ?? null
    const threadId = response.data.threadId ?? replyToMessageId ?? null
    const link = await linkOutboundEmail(auth.supabase, {
      accountId: sanitizeOptionalString(body.account_id),
      contactId: sanitizeOptionalString(body.contact_id),
      threadId,
      to,
      cc,
      selfEmails: [auth.user.email ?? ''],
    })

    const { error: logError } = await insertEmailLog((row) => auth.supabase.from('email_logs').insert(row), {
      gmail_message_id: messageId,
      gmail_thread_id: threadId,
      account_id: link.account_id,
      contact_id: link.contact_id,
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
      attachments: attachments?.length ? await getSentAttachments(messageId) : [],
      sent_at: new Date().toISOString(),
    }, trackingFields(trackingToken, requestIp(request.headers)))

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
