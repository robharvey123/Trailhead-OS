import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import { ensureSessionStarted, wahaConfigured, wahaSession } from '@/lib/messaging/waha/client'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Start (or restart) the WhatsApp session on the WAHA server with our webhook,
 * and make sure there is an account row for it. The page then polls
 * /api/messaging/accounts/<id>/qr for the QR code to scan.
 */
export async function POST() {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  if (!wahaConfigured()) {
    return NextResponse.json({ error: 'Add WAHA_URL, WAHA_API_KEY and WAHA_WEBHOOK_SECRET in Vercel first.' }, { status: 400 })
  }
  const { service, userId } = auth
  try {
    const session = await ensureSessionStarted()
    const name = wahaSession()
    const { data: existing } = await service.from('messaging_accounts').select('id, status').eq('external_account_id', name).maybeSingle()
    const working = session.status === 'WORKING'
    if (existing) {
      if (!working) {
        await service.from('messaging_accounts').update({ status: 'pending', status_detail: null, connected_by: userId }).eq('id', existing.id)
      }
      return NextResponse.json({ id: existing.id })
    }
    const { data, error } = await service
      .from('messaging_accounts')
      .insert({ provider: 'waha', channel: 'whatsapp', external_account_id: name, status: 'pending', connected_by: userId })
      .select('id')
      .single()
    if (error || !data) throw new Error(error?.message ?? 'Could not save the connection')
    return NextResponse.json({ id: data.id })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not reach the WAHA server' }, { status: 502 })
  }
}
