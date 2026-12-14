import type { SupabaseClient } from '@supabase/supabase-js'
import { partyLinkedinKeys, profileUrlFor } from './linkedin/keys'
import { phoneKey } from './phone'
import { storeWhatsAppMessages, type WhatsAppSinkResult } from './sinks/whatsapp'
import type { InboundMessage, MessagingAccount, MessagingChannel, MessagingIdentity, Party, ResolvedParty } from './types'

// The bridge's one entry point for a message, from the webhook or the history
// pull: match the people in the chat to CRM contacts, keep the identities list
// current, then hand matched chats to the channel's sink. A chat with no
// matched contact stores no text at all; it only shows up under Unmatched
// chats in Settings, so personal chats stay out of the OS until Rob links one.

/** Identity key: the phone key when the channel gives a number, else the provider id. */
export function identityKey(channel: MessagingChannel, p: Pick<Party, 'phone' | 'providerId'>): string {
  return (channel === 'whatsapp' ? phoneKey(p.phone) : null) ?? p.providerId
}

/** The people in the chat other than the account owner. */
export function otherParties(msg: InboundMessage): Party[] {
  const seen = new Set<string>()
  const out: Party[] = []
  const all = msg.fromSelf ? msg.attendees : [msg.sender, ...msg.attendees]
  for (const p of all) {
    if (p.isSelf || !p.providerId || seen.has(p.providerId)) continue
    if (msg.fromSelf && p.providerId === msg.sender.providerId) continue
    seen.add(p.providerId)
    out.push(p)
  }
  return out
}

/** Read-only: who each party is in the CRM. Manual links and ignores win over phone matches. */
export async function resolveParties(supabase: SupabaseClient, channel: MessagingChannel, parties: Party[]): Promise<ResolvedParty[]> {
  if (parties.length === 0) return []
  const keys = parties.map((p) => identityKey(channel, p))
  const { data: idRows, error } = await supabase
    .from('messaging_identities')
    .select('identifier, contact_id, ignored, contact:contacts(id, name, account_id)')
    .eq('channel', channel)
    .in('identifier', keys)
  if (error) throw new Error(`Identity lookup failed: ${error.message}`)
  type IdRow = { identifier: string; contact_id: string | null; ignored: boolean; contact: { id: string; name: string; account_id: string | null } | null }
  const identities = new Map((idRows as unknown as IdRow[] | null ?? []).map((r) => [r.identifier, r]))

  type Hit = { id: string; name: string; account_id: string | null; key: string }
  const unlinked = (i: number) => !identities.get(keys[i])?.contact_id
  // Contact lookup key(s) per party: the phone key on WhatsApp, the profile
  // keys (vanity name, member id) on LinkedIn.
  const lookupKeys = parties.map((p, i) =>
    !unlinked(i) ? [] : channel === 'whatsapp' ? (phoneKey(p.phone) === keys[i] ? [keys[i]] : []) : channel === 'linkedin' ? partyLinkedinKeys(p) : []
  )
  const allKeys = [...new Set(lookupKeys.flat())]
  const byKey = new Map<string, Hit>()
  if (allKeys.length) {
    const fn = channel === 'whatsapp' ? 'contacts_by_phone_keys' : 'contacts_by_linkedin_keys'
    const { data, error: rpcError } = await supabase.rpc(fn, { keys: allKeys })
    if (rpcError) throw new Error(`Contact match failed: ${rpcError.message}`)
    for (const c of (data ?? []) as Hit[]) {
      if (!byKey.has(c.key)) byKey.set(c.key, c) // oldest contact wins on duplicates
    }
  }

  return parties.map((p, i) => {
    const key = keys[i]
    const ident = identities.get(key)
    const matched = lookupKeys[i].map((k) => byKey.get(k)).find(Boolean) ?? null
    const contact = ident?.contact ?? (ident?.contact_id ? null : matched)
    return {
      ...p,
      identifier: key,
      contactId: contact?.id ?? null,
      contactName: contact?.name ?? null,
      accountId: contact?.account_id ?? null,
      ignored: ident?.ignored ?? false,
    }
  })
}

/** Should this chat be stored? Yes when a non-ignored party is a contact. */
export function chatIsMatched(resolved: ResolvedParty[]): boolean {
  return resolved.some((r) => r.contactId && !r.ignored)
}

/**
 * Upsert the identities seen in a chat. `counts` says how many messages to
 * add to each identifier (the sender in a group, the other person in a 1:1).
 */
export async function recordIdentities(
  supabase: SupabaseClient,
  account: MessagingAccount,
  chatId: string,
  resolved: ResolvedParty[],
  counts: Map<string, number>,
  seenAt: string
): Promise<void> {
  if (resolved.length === 0) return
  const { data: existing } = await supabase
    .from('messaging_identities')
    .select('*')
    .eq('channel', account.channel)
    .in('identifier', resolved.map((r) => r.identifier))
  const byKey = new Map(((existing ?? []) as MessagingIdentity[]).map((r) => [r.identifier, r]))
  const autoMatch = account.channel === 'whatsapp' ? 'phone' : 'profile'
  for (const r of resolved) {
    const cur = byKey.get(r.identifier)
    const add = counts.get(r.identifier) ?? 0
    const lastSeen = cur?.last_seen_at && cur.last_seen_at > seenAt ? cur.last_seen_at : seenAt
    if (cur) {
      const patch: Record<string, unknown> = {
        message_count: cur.message_count + add,
        last_seen_at: lastSeen,
        last_chat_id: chatId,
        account_id: account.id,
      }
      if (r.name && !cur.display_name) patch.display_name = r.name
      if (r.phone && !cur.phone) patch.phone = r.phone
      if (account.channel === 'linkedin') {
        const url = profileUrlFor(r)
        if (url && cur.profile_url !== url && (!cur.profile_url || r.handle)) patch.profile_url = url
        if (r.headline && cur.headline !== r.headline) patch.headline = r.headline
      }
      if (!cur.contact_id && r.contactId && !cur.ignored) {
        patch.contact_id = r.contactId
        patch.matched_by = autoMatch
      }
      await supabase.from('messaging_identities').update(patch).eq('id', cur.id)
    } else {
      const { error } = await supabase.from('messaging_identities').insert({
        channel: account.channel,
        identifier: r.identifier,
        provider_id: r.providerId,
        display_name: r.name,
        phone: r.phone,
        contact_id: r.contactId,
        matched_by: r.contactId ? autoMatch : null,
        account_id: account.id,
        ...(account.channel === 'linkedin' ? { profile_url: profileUrlFor(r), headline: r.headline ?? null } : {}),
        last_chat_id: chatId,
        message_count: add,
        last_seen_at: seenAt,
      })
      // A concurrent webhook inserted it first: the next message bumps the count.
      if (error && error.code !== '23505') throw new Error(`Identity save failed: ${error.message}`)
    }
  }
}

/** Message counts per identity for a batch of messages from one chat. */
export function countByIdentity(channel: MessagingChannel, msgs: InboundMessage[], others: Party[]): Map<string, number> {
  const counts = new Map<string, number>()
  const bump = (p: Party) => {
    const k = identityKey(channel, p)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  for (const m of msgs) {
    if (m.kind !== 'new') continue
    if (!m.fromSelf) bump(m.sender)
    else if (!m.isGroup && others[0]) bump(others[0])
  }
  return counts
}

export type IngestResult =
  | { stored: false; reason: 'unmatched' | 'ignored' | 'channel_not_stored' }
  | ({ stored: true } & WhatsAppSinkResult)

/**
 * Store a batch of messages from ONE chat. The webhook passes one message; the
 * history pull passes a chat's recent messages so matching runs once per chat.
 */
export async function ingestChat(supabase: SupabaseClient, account: MessagingAccount, msgs: InboundMessage[]): Promise<IngestResult> {
  if (msgs.length === 0) return { stored: false, reason: 'unmatched' }
  const latest = msgs.reduce((a, b) => (a.occurredAt > b.occurredAt ? a : b))
  // Union across the batch: a group's history only names whoever spoke.
  const seen = new Set<string>()
  const others = msgs.flatMap(otherParties).filter((p) => !seen.has(p.providerId) && !!seen.add(p.providerId))
  const resolved = await resolveParties(supabase, account.channel, others)
  await recordIdentities(supabase, account, latest.chatId, resolved, countByIdentity(account.channel, msgs, others), latest.occurredAt)

  const now = new Date().toISOString()
  await supabase.from('messaging_accounts').update({ last_event_at: now }).eq('id', account.id)

  if (!chatIsMatched(resolved)) {
    const anyIgnored = resolved.some((r) => r.contactId && r.ignored)
    return { stored: false, reason: anyIgnored ? 'ignored' : 'unmatched' }
  }

  switch (account.channel) {
    case 'whatsapp':
    case 'linkedin':
      // Both land in the chat tables; the sink keys and labels by channel.
      return { stored: true, ...(await storeWhatsAppMessages(supabase, account, msgs, resolved)) }
    // Instagram: add a provider adapter and a case here. Until then its chats
    // are matched and counted, not stored.
    default:
      return { stored: false, reason: 'channel_not_stored' }
  }
}
