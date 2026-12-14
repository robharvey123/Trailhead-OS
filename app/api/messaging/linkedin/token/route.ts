import { NextResponse } from 'next/server'
import { hashBridgeToken, newBridgeToken } from '@/lib/messaging/linkedin/bridge'
import { requireMessagingOwner } from '@/lib/messaging/owner'

export const runtime = 'nodejs'

/**
 * Make (or replace) the bridge token the LinkedIn Chrome extension signs in
 * with. Shown once; only its sha256 is stored. Replacing it signs the old
 * extension install out. Owner only.
 */
export async function POST() {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { service, userId } = auth
  const token = newBridgeToken()
  const hash = hashBridgeToken(token)

  const { data: existing } = await service
    .from('messaging_accounts')
    .select('id, status')
    .eq('provider', 'extension')
    .eq('channel', 'linkedin')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (existing) {
    const { error } = await service
      .from('messaging_accounts')
      .update({
        bridge_token_hash: hash,
        status: existing.status === 'connected' ? 'connected' : 'pending',
        status_detail: existing.status === 'connected' ? 'New token made. Paste it into the extension to keep syncing.' : null,
        connected_by: userId,
      })
      .eq('id', existing.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ id: existing.id, token })
  }

  const { data, error } = await service
    .from('messaging_accounts')
    .insert({ provider: 'extension', channel: 'linkedin', status: 'pending', bridge_token_hash: hash, connected_by: userId, label: 'LinkedIn' })
    .select('id')
    .single()
  if (error || !data) return NextResponse.json({ error: error?.message ?? 'Could not save the connection' }, { status: 500 })
  return NextResponse.json({ id: data.id, token })
}
