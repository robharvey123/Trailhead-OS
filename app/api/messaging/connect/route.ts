import { NextRequest, NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount, MessagingChannel } from '@/lib/messaging/types'
import { createHostedLink, ensureWebhooks, unipileConfigured } from '@/lib/messaging/unipile/client'

export const runtime = 'nodejs'

// WhatsApp first. LinkedIn and Instagram connect the same way once their sinks exist.
const CONNECTABLE: MessagingChannel[] = ['whatsapp']

/** Start (or restart) a connection: returns Unipile's hosted QR page to open. */
export async function POST(request: NextRequest) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  if (!unipileConfigured()) {
    return NextResponse.json({ error: 'Add UNIPILE_DSN, UNIPILE_API_KEY and UNIPILE_WEBHOOK_SECRET in Vercel first.' }, { status: 400 })
  }
  const body = (await request.json().catch(() => ({}))) as { channel?: string; reconnectId?: string }
  const { service, userId } = auth

  try {
    await ensureWebhooks()

    if (body.reconnectId) {
      const { data } = await service.from('messaging_accounts').select('*').eq('id', body.reconnectId).maybeSingle()
      const account = data as MessagingAccount | null
      if (!account?.external_account_id) return NextResponse.json({ error: 'Nothing to reconnect' }, { status: 404 })
      const url = await createHostedLink({ channel: account.channel, pendingId: account.id, reconnectAccountId: account.external_account_id })
      return NextResponse.json({ url })
    }

    const channel = body.channel as MessagingChannel
    if (!CONNECTABLE.includes(channel)) return NextResponse.json({ error: 'That channel is not available yet' }, { status: 400 })

    // Reuse an unfinished attempt rather than piling up pending rows.
    const { data: pending } = await service
      .from('messaging_accounts')
      .select('id')
      .eq('channel', channel)
      .eq('status', 'pending')
      .is('external_account_id', null)
      .limit(1)
      .maybeSingle()
    let pendingId = pending?.id as string | undefined
    if (pendingId) {
      await service.from('messaging_accounts').update({ connected_by: userId }).eq('id', pendingId)
    } else {
      const { data, error } = await service
        .from('messaging_accounts')
        .insert({ channel, status: 'pending', connected_by: userId })
        .select('id')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'Could not start the connection')
      pendingId = data.id as string
    }
    const url = await createHostedLink({ channel, pendingId })
    return NextResponse.json({ url })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not start the connection' }, { status: 502 })
  }
}
