import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { updateDraft, deleteDraft, sendDraft, getDraft, composeOutboundEmail, getSentAttachments } from '@/lib/google/gmail'
import { parseOutbound } from '../route'
import { withMailbox } from '@/lib/google/mailbox-route'
import { linkOutboundEmail } from '@/lib/google/link-outbound'
import { insertEmailLog, newTrackingToken, requestIp, trackingFields, wantsTracking } from '@/lib/email/tracking'

async function handleGET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { ok, response } = await getAuthenticatedSupabase()
  if (!ok) return response
  try {
    const { id } = await params
    return NextResponse.json({ draft: await getDraft(id) })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to load draft' }, { status: 500 })
  }
}

async function handlePATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { ok, response } = await getAuthenticatedSupabase()
  if (!ok) return response
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    await updateDraft(id, parseOutbound(body))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to update draft' }, { status: 500 })
  }
}

async function handleDELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { ok, response } = await getAuthenticatedSupabase()
  if (!ok) return response
  try {
    const { id } = await params
    await deleteDraft(id)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to delete draft' }, { status: 500 })
  }
}

// Send an existing draft. Uses drafts.send so Gmail removes the draft itself.
// The payload logs the sent message into email_logs so the thread updates
// immediately (same shape the send route logs). When it carries the full email
// (send: true), the draft is rewritten with it first, adding the open tracking
// pixel at the last moment so the saved draft itself never holds one.
async function handlePOST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    let trackingToken: string | undefined
    if (body.send === true) {
      trackingToken = wantsTracking(body.track) ? newTrackingToken() : undefined
      await updateDraft(id, { ...parseOutbound(body), trackingToken })
    }
    const sent = await sendDraft(id)

    const splitAddrs = (v: unknown) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
    const link = await linkOutboundEmail(auth.supabase, {
      accountId: str(body.account_id),
      contactId: str(body.contact_id),
      threadId: sent.threadId ?? null,
      to: str(body.to),
      cc: str(body.cc),
      selfEmails: [auth.user.email ?? ''],
    })
    const html = str(body.body)
    const composed = html ? composeOutboundEmail(html) : null
    await insertEmailLog((row) => auth.supabase.from('email_logs').insert(row), {
      gmail_message_id: sent.id ?? null,
      gmail_thread_id: sent.threadId ?? null,
      account_id: link.account_id,
      contact_id: link.contact_id,
      direction: 'outbound',
      from_address: auth.user.email ?? '',
      to_addresses: splitAddrs(body.to),
      cc_addresses: splitAddrs(body.cc),
      bcc_addresses: splitAddrs(body.bcc),
      subject: str(body.subject) ?? '',
      snippet: (composed?.text ?? '').slice(0, 200),
      body_html: composed?.html ?? null,
      body_text: composed?.text ?? null,
      // A draft can carry attachments saved earlier, so always read them back.
      attachments: await getSentAttachments(sent.id),
      sent_at: new Date().toISOString(),
    }, trackingFields(trackingToken, requestIp(request.headers))).then(() => {}, () => {})

    return NextResponse.json({ ok: true, message_id: sent.id ?? null, thread_id: sent.threadId ?? null })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to send draft' }, { status: 500 })
  }
}

export const GET = withMailbox(handleGET)
export const PATCH = withMailbox(handlePATCH)
export const DELETE = withMailbox(handleDELETE)
export const POST = withMailbox(handlePOST)
