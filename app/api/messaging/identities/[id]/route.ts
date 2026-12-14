import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { backfillAccount } from '@/lib/messaging/backfill'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import type { MessagingAccount, MessagingIdentity } from '@/lib/messaging/types'

export const runtime = 'nodejs'
export const maxDuration = 120

/**
 * Link an unmatched person to a contact (pulls that chat's last 30 days so it
 * appears on the contact straight away), or ignore them so their chat is never
 * stored. Body: { contact_id: uuid | null } and/or { ignored: boolean }, or
 * { create_contact: true } to add a LinkedIn person as a new contact first.
 * LinkedIn history is pulled by the Chrome extension on its next run.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { service } = auth
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { contact_id?: string | null; ignored?: boolean; create_contact?: boolean }

  const { data } = await service.from('messaging_identities').select('*').eq('id', id).maybeSingle()
  const identity = data as MessagingIdentity | null
  if (!identity) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (body.create_contact) {
    if (identity.channel !== 'linkedin') return NextResponse.json({ error: 'Only LinkedIn people can be added from here' }, { status: 400 })
    const created = await createContactFromIdentity(service, identity, auth.userId)
    if ('error' in created) return NextResponse.json({ error: created.error }, { status: 500 })
    body.contact_id = created.id
  }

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

  if (identity.channel === 'linkedin') {
    if (body.contact_id) {
      // The extension pulls this chat's history on its next run.
      await service.from('messaging_identities').update({ history_requested_at: new Date().toISOString() }).eq('id', id)
      // Keep the profile on the contact, so future chats match by themselves.
      if (identity.profile_url) {
        await service.from('contacts').update({ linkedin_url: identity.profile_url }).eq('id', body.contact_id).is('linkedin_url', null)
      }
    }
    return NextResponse.json({ ok: true, pulled: 0, contact_id: body.contact_id ?? null, history_requested: !!body.contact_id })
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

/** A new contact from a LinkedIn person: name, profile URL, and headline as the role. */
async function createContactFromIdentity(
  service: SupabaseClient,
  identity: MessagingIdentity,
  userId: string
): Promise<{ id: string } | { error: string }> {
  const name = identity.display_name?.trim() || 'LinkedIn contact'
  const { data, error } = await service
    .from('contacts')
    .insert({
      name,
      linkedin_url: identity.profile_url ?? null,
      role: identity.headline?.slice(0, 200) ?? null,
      channel: 'linkedin',
      status: 'lead',
      owner_user_id: userId,
    })
    .select('id')
    .single()
  if (error || !data) return { error: error?.message ?? 'Could not create the contact' }
  return { id: (data as { id: string }).id }
}
