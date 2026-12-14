import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount } from '@/lib/messaging/types'
import { logoutSession } from '@/lib/messaging/waha/client'

export const runtime = 'nodejs'

/**
 * Disconnect: logs the WAHA session out (the linked device drops off the phone)
 * and stops ingest; for LinkedIn, revokes the extension's token. Messages
 * already filed stay on the contacts.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { id } = await params
  const { data } = await auth.service.from('messaging_accounts').select('*').eq('id', id).maybeSingle()
  const account = data as MessagingAccount | null
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (account.provider === 'extension') {
    // LinkedIn bridge: forget the token, so the extension stops being accepted.
    await auth.service
      .from('messaging_accounts')
      .update({ status: 'disconnected', status_detail: 'Disconnected from Settings.', bridge_token_hash: null })
      .eq('id', id)
    return NextResponse.json({ ok: true })
  }
  try {
    await logoutSession()
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'The WAHA server refused the disconnect' }, { status: 502 })
  }
  await auth.service.from('messaging_accounts').update({ status: 'disconnected', status_detail: 'Disconnected from Settings.' }).eq('id', id)
  return NextResponse.json({ ok: true })
}
