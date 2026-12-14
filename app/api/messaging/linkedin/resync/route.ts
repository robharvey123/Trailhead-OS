import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount } from '@/lib/messaging/types'

export const runtime = 'nodejs'

/**
 * Ask the extension to list the LinkedIn inbox again from the top on its next
 * run (within a few minutes), catching up any chats with contacts. Owner only.
 */
export async function POST() {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { data } = await auth.service
    .from('messaging_accounts')
    .select('*')
    .eq('provider', 'extension')
    .eq('channel', 'linkedin')
    .neq('status', 'disconnected')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const account = data as MessagingAccount | null
  if (!account) return NextResponse.json({ error: 'LinkedIn is not connected' }, { status: 404 })
  const sync_state = { ...((account.sync_state ?? {}) as Record<string, unknown>), resync_requested_at: new Date().toISOString() }
  const { error } = await auth.service.from('messaging_accounts').update({ sync_state }).eq('id', account.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
