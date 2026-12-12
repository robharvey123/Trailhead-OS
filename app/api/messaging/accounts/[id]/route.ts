import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount } from '@/lib/messaging/types'
import { deleteAccount } from '@/lib/messaging/unipile/client'

export const runtime = 'nodejs'

/**
 * Disconnect: removes the account from Unipile (the linked device drops off the
 * phone) and stops ingest. Messages already filed stay on the contacts.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { id } = await params
  const { data } = await auth.service.from('messaging_accounts').select('*').eq('id', id).maybeSingle()
  const account = data as MessagingAccount | null
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    if (account.external_account_id) await deleteAccount(account.external_account_id)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unipile refused the disconnect' }, { status: 502 })
  }
  if (account.status === 'pending' && !account.external_account_id) {
    await auth.service.from('messaging_accounts').delete().eq('id', id)
  } else {
    await auth.service.from('messaging_accounts').update({ status: 'disconnected', status_detail: 'Disconnected from Settings.' }).eq('id', id)
  }
  return NextResponse.json({ ok: true })
}
