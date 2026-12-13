import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { accountByExternalId, describeSession } from '@/lib/messaging/accounts'
import { ingestChat } from '@/lib/messaging/ingest'
import { notifyWhatsAppMessage, shouldNotify } from '@/lib/messaging/notify'
import { verifyWahaSignature } from '@/lib/messaging/waha/client'
import { wahaToInbound } from '@/lib/messaging/waha/inbound'
import { mapSessionStatus } from '@/lib/messaging/waha/normalise'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * WAHA webhooks: message.any (sent and received), message.edited,
 * message.revoked and session.status. Signed with X-Webhook-Hmac (sha512 of
 * the raw body, key WAHA_WEBHOOK_SECRET).
 */
export async function POST(request: NextRequest) {
  const secret = process.env.WAHA_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'WAHA webhook is not configured' }, { status: 500 })
  const raw = await request.text()
  if (!verifyWahaSignature(raw, request.headers.get('x-webhook-hmac'), secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { event?: string; session?: string; payload?: unknown; me?: { id?: string } | null }
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const event = body.event ?? ''
  const session = body.session ?? ''
  const supabase = createServiceClient() as unknown as SupabaseClient
  const account = session ? await accountByExternalId(supabase, session) : null
  if (!account || account.status === 'disconnected') return NextResponse.json({ received: true, skipped: 'account' })

  if (event === 'session.status') {
    const status = String((body.payload as { status?: string } | undefined)?.status ?? '')
    const mapped = mapSessionStatus(status, account.status === 'connected' || account.status === 'reconnect')
    if (mapped) {
      const patch: Record<string, unknown> = { status: mapped.status, status_detail: mapped.detail }
      if (mapped.status === 'connected' && body.me?.id) Object.assign(patch, describeSession({ me: body.me }))
      await supabase.from('messaging_accounts').update(patch).eq('id', account.id)
    }
    return NextResponse.json({ received: true })
  }

  try {
    const msg = await wahaToInbound(event, body.payload, {
      session,
      selfId: account.self_provider_id ?? body.me?.id ?? null,
      lidCache: new Map(),
      lookupGroupName: true,
    })
    if (!msg) return NextResponse.json({ received: true, skipped: 'event' })
    const result = await ingestChat(supabase, account, [msg])
    if (result.stored && shouldNotify(msg, result.inserted)) await notifyWhatsAppMessage(supabase, msg, result.conversationId)
    return NextResponse.json({ received: true, stored: result.stored })
  } catch (err) {
    // 500 so WAHA retries; the Sync button is the backstop.
    console.error('WAHA webhook ingest failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Ingest failed' }, { status: 500 })
  }
}
