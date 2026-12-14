import { NextResponse } from 'next/server'
import { backfillAccount } from '@/lib/messaging/backfill'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount } from '@/lib/messaging/types'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Pull the last 30 days of chats with CRM contacts. Safe to repeat: messages dedupe by id. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { id } = await params
  const { data } = await auth.service.from('messaging_accounts').select('*').eq('id', id).maybeSingle()
  const account = data as MessagingAccount | null
  if (!account?.external_account_id || account.status === 'disconnected') {
    return NextResponse.json({ error: 'Connect the account first' }, { status: 400 })
  }
  if (account.provider !== 'waha') return NextResponse.json({ error: 'LinkedIn syncs from the Chrome extension; use Sync in its Settings card' }, { status: 400 })
  try {
    const result = await backfillAccount(auth.service, account, { days: 30, maxChats: 60 })
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 502 })
  }
}
