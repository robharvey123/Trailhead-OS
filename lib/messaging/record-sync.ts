import type { SupabaseClient } from '@supabase/supabase-js'
import { backfillAccount } from './backfill'
import { linkedinKey } from './linkedin/keys'
import { dialDigits, phoneKey } from './phone'
import type { MessagingAccount, MessagingIdentity } from './types'
import { lidForPhone, listChatMessages } from './waha/client'

// "Sync now" on a contact or account page. Links WhatsApp people whose number
// matches the contact (covers a number added after their messages were seen)
// and pulls those chats, so the Activity feed catches up without waiting for
// the next message.

export interface RecordSyncResult {
  connected: boolean
  linked: number
  chats: number
  inserted: number
}

const SYNC_DAYS = 90
const MAX_CONTACTS = 25

async function connectedAccount(service: SupabaseClient): Promise<MessagingAccount | null> {
  const { data } = await service
    .from('messaging_accounts')
    .select('*')
    .eq('provider', 'waha')
    .eq('channel', 'whatsapp')
    .eq('status', 'connected')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const account = data as MessagingAccount | null
  return account?.external_account_id ? account : null
}

/** The chat id WAHA keeps a 1:1 under: the phone form when it has history there, else the privacy id. */
async function directChatId(digits: string): Promise<string | null> {
  const pn = `${digits}@c.us`
  try {
    if ((await listChatMessages(pn, 1)).length > 0) return pn
  } catch {
    // fall through to the privacy id
  }
  return lidForPhone(digits)
}

export async function syncContactsWhatsApp(service: SupabaseClient, contactIds: string[]): Promise<RecordSyncResult> {
  const account = await connectedAccount(service)
  const result: RecordSyncResult = { connected: !!account, linked: 0, chats: 0, inserted: 0 }
  if (!account || contactIds.length === 0) return result

  const { data } = await service.from('contacts').select('id, phone').in('id', contactIds.slice(0, MAX_CONTACTS))
  const contacts = (data ?? []) as Array<{ id: string; phone: string | null }>
  const chatIds = new Set<string>()

  for (const c of contacts) {
    const key = phoneKey(c.phone)
    const filters = [`contact_id.eq.${c.id}`, ...(key ? [`identifier.eq.${key}`] : [])]
    const { data: rows } = await service.from('messaging_identities').select('*').eq('channel', 'whatsapp').or(filters.join(','))
    const identities = ((rows ?? []) as MessagingIdentity[]).filter((i) => !i.ignored && (!i.contact_id || i.contact_id === c.id))

    for (const i of identities) {
      if (!i.contact_id) {
        await service.from('messaging_identities').update({ contact_id: c.id, matched_by: 'phone' }).eq('id', i.id)
        if (i.provider_id) await service.from('whatsapp_participants').update({ contact_id: c.id }).eq('wa_id', i.provider_id).is('contact_id', null)
        result.linked++
      }
      // Their group chats come along too.
      if (i.last_chat_id?.endsWith('@g.us')) chatIds.add(i.last_chat_id)
    }

    const digits = identities.map((i) => i.phone?.replace(/\D/g, '')).find((d) => d && d.length >= 10) ?? dialDigits(c.phone)
    if (digits) {
      const chat = await directChatId(digits)
      if (chat) chatIds.add(chat)
    }
  }

  if (chatIds.size === 0) return result
  const r = await backfillAccount(service, account, { chatIds: [...chatIds], days: SYNC_DAYS })
  result.chats = r.chats
  result.inserted = r.inserted
  return result
}

export interface LinkedInRecordSyncResult {
  connected: boolean
  /** People newly linked to the contact(s) by their LinkedIn URL. */
  linked: number
  /** Chats the extension will pull on its next run. */
  requested: number
}

/**
 * LinkedIn side of "Sync now": link LinkedIn people whose profile matches the
 * contact's LinkedIn URL (covers a URL added after their messages were seen)
 * and ask the Chrome extension for those chats on its next run.
 */
export async function syncContactsLinkedIn(service: SupabaseClient, contactIds: string[]): Promise<LinkedInRecordSyncResult> {
  const { data: acc } = await service
    .from('messaging_accounts')
    .select('id')
    .eq('provider', 'extension')
    .eq('channel', 'linkedin')
    .eq('status', 'connected')
    .limit(1)
  const result: LinkedInRecordSyncResult = { connected: (acc?.length ?? 0) > 0, linked: 0, requested: 0 }
  if (!result.connected || contactIds.length === 0) return result

  const { data } = await service.from('contacts').select('id, linkedin_url').in('id', contactIds.slice(0, MAX_CONTACTS))
  const now = new Date().toISOString()
  for (const c of (data ?? []) as Array<{ id: string; linkedin_url: string | null }>) {
    const key = linkedinKey(c.linkedin_url)?.replace(/[^a-z0-9_-]/g, '')
    const filters = [`contact_id.eq.${c.id}`, ...(key ? [`profile_url.ilike.*/in/${key}`, `identifier.ilike.${key}`] : [])]
    const { data: rows } = await service.from('messaging_identities').select('*').eq('channel', 'linkedin').or(filters.join(','))
    for (const i of (rows ?? []) as MessagingIdentity[]) {
      if (i.ignored || (i.contact_id && i.contact_id !== c.id)) continue
      const patch: Record<string, unknown> = { history_requested_at: now }
      if (!i.contact_id) {
        patch.contact_id = c.id
        patch.matched_by = 'profile'
        result.linked++
        if (i.provider_id) await service.from('whatsapp_participants').update({ contact_id: c.id }).eq('wa_id', i.provider_id).is('contact_id', null)
      }
      await service.from('messaging_identities').update(patch).eq('id', i.id)
      if (i.last_chat_id) result.requested++
    }
  }
  return result
}
