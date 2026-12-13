import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import { SendError, sendWhatsApp, type SendTarget } from '@/lib/messaging/send'
import { WahaError } from '@/lib/messaging/waha/client'

export const runtime = 'nodejs'

/**
 * Owner only. Send one WhatsApp message to one chat: { conversationId, text }
 * replies in a synced 1:1 or group chat, { contactId, text } starts a 1:1 with
 * that contact's mobile. Exactly one target per request; no bulk sending.
 */
export async function POST(request: Request) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response

  const body = (await request.json().catch(() => null)) as { conversationId?: unknown; contactId?: unknown; text?: unknown } | null
  const conversationId = typeof body?.conversationId === 'string' ? body.conversationId : null
  const contactId = typeof body?.contactId === 'string' ? body.contactId : null
  if (!!conversationId === !!contactId) {
    return NextResponse.json({ error: 'Send to one chat: give a conversationId or a contactId' }, { status: 400 })
  }
  const target: SendTarget = conversationId ? { conversationId } : { contactId: contactId! }

  try {
    const result = await sendWhatsApp(auth.service, target, body?.text)
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof SendError) return NextResponse.json({ error: err.message }, { status: err.status })
    const message = err instanceof Error ? err.message : 'Send failed'
    return NextResponse.json({ error: err instanceof WahaError ? `WhatsApp refused the message. ${message}` : message }, { status: 502 })
  }
}
