import { NextRequest, NextResponse } from 'next/server'
import { backfillAccount } from '@/lib/messaging/backfill'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount, MessagingIdentity } from '@/lib/messaging/types'

export const runtime = 'nodejs'
export const maxDuration = 120

/**
 * Link an unmatched person to a contact (pulls that chat's last 30 days so it
 * appears on the contact straight away), or ignore them so their chat is never
 * stored. Body: { contact_id: uuid | null } and/or { ignored: boolean }.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { service } = auth
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { contact_id?: string | null; ignored?: boolean }

  const { data } = await service.from('messaging_identities').select('*').eq('id', id).maybeSingle()
  const identity = data as MessagingIdentity | null
  if (!identity) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const patch: Record<string, unknown> = {}
  if (body.contact_id !== undefined) {
    if (body.contact_id) {
      const { data: contact } = await service.from('contacts').select('id').eq('id', body.contact_id).maybeSingle()
      if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 400 })
    }
    patch.contact_id = body.contact_id || null
    patch.matched_by = body.contact_id ? 'manual' : null
    if (body.contact_id) patch.ignored = false
  }
  if (typeof body.ignored === 'boolean') patch.ignored = body.ignored
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

  const { error } = await service.from('messaging_identities').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Existing bridge participants for this person follow the link.
  if (identity.provider_id && body.contact_id !== undefined) {
    await service.from('whatsapp_participants').update({ contact_id: body.contact_id || null }).eq('wa_id', identity.provider_id)
  }

  let pulled = 0
  if (body.contact_id && identity.last_chat_id && identity.account_id) {
    const { data: acc } = await service.from('messaging_accounts').select('*').eq('id', identity.account_id).maybeSingle()
    const account = acc as MessagingAccount | null
    if (account?.external_account_id && account.status === 'connected') {
      try {
        const r = await backfillAccount(service, account, { chatIds: [identity.last_chat_id], days: 30 })
        pulled = r.inserted
      } catch (err) {
        console.error('Messaging link backfill failed:', err instanceof Error ? err.message : err)
      }
    }
  }
  return NextResponse.json({ ok: true, pulled })
}
