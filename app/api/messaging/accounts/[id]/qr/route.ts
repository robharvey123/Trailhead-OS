import { after, NextResponse } from 'next/server'
import { describeSession } from '@/lib/messaging/accounts'
import { backfillAccount } from '@/lib/messaging/backfill'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount } from '@/lib/messaging/types'
import { getQrDataUrl, getSession } from '@/lib/messaging/waha/client'

export const runtime = 'nodejs'
export const maxDuration = 300

/**
 * Polled by Settings while linking: { state: 'scan', qr } until the phone
 * scans, then { state: 'connected' } (and the last 30 days are pulled in the
 * background).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { service } = auth
  const { id } = await params
  const { data } = await service.from('messaging_accounts').select('*').eq('id', id).maybeSingle()
  const account = data as MessagingAccount | null
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  try {
    const session = await getSession()
    if (!session) return NextResponse.json({ state: 'error', message: 'The WhatsApp session is not on the server. Press Connect again.' })
    if (session.status === 'WORKING') {
      const wasConnected = account.status === 'connected'
      const { data: updated } = await service
        .from('messaging_accounts')
        .update({ status: 'connected', status_detail: null, ...describeSession(session) })
        .eq('id', id)
        .select('*')
        .single()
      if (!wasConnected && updated) {
        after(async () => {
          try {
            await backfillAccount(service, updated as MessagingAccount, { days: 30, maxChats: 60 })
          } catch (err) {
            console.error('WhatsApp backfill after connect failed:', err instanceof Error ? err.message : err)
          }
        })
      }
      return NextResponse.json({ state: 'connected' })
    }
    if (session.status === 'SCAN_QR_CODE') {
      return NextResponse.json({ state: 'scan', qr: await getQrDataUrl() })
    }
    if (session.status === 'FAILED' || session.status === 'STOPPED') {
      return NextResponse.json({ state: 'error', message: 'The QR code expired. Press Connect to get a new one.' })
    }
    return NextResponse.json({ state: 'starting' })
  } catch (err) {
    return NextResponse.json({ state: 'error', message: err instanceof Error ? err.message : 'Could not reach the WAHA server' })
  }
}
