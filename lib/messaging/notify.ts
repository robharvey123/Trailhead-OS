import type { SupabaseClient } from '@supabase/supabase-js'
import { CHANNEL_LABELS, type InboundMessage } from './types'

// Push to the owner when a contact, or a group with a contact in it, sends a
// WhatsApp or LinkedIn message. Only chats the bridge stores get here, so personal chats
// with people outside the CRM never notify. Owner only: these chats are.

const FRESH_MS = 15 * 60 * 1000

export function shouldNotify(msg: InboundMessage, inserted: number, now = Date.now()): boolean {
  if (msg.kind !== 'new' || msg.fromSelf || inserted === 0) return false
  return now - new Date(msg.occurredAt).getTime() < FRESH_MS
}

export function previewText(msg: InboundMessage, max = 140): string {
  const text = msg.text?.replace(/\s+/g, ' ').trim()
  if (text) return text.length > max ? `${text.slice(0, max - 1)}…` : text
  const media = msg.attachments[0]?.type
  return media === 'image' ? '📷 Photo' : media === 'video' ? '🎥 Video' : media === 'audio' ? '🎤 Voice message' : media ? '📎 Attachment' : 'New message'
}

export async function notifyWhatsAppMessage(supabase: SupabaseClient, msg: InboundMessage, conversationId: string): Promise<void> {
  try {
    // Loaded here so the pure helpers above stay importable without Supabase env.
    const { pushToUser } = await import('@/lib/push/server')
    const [{ data: conv }, { data: sender }, { data: owners }] = await Promise.all([
      supabase.from('whatsapp_conversations').select('title, account_id').eq('id', conversationId).maybeSingle(),
      supabase
        .from('whatsapp_participants')
        .select('display_name, contact_id, contact:contacts(name)')
        .eq('conversation_id', conversationId)
        .eq('wa_id', msg.sender.providerId)
        .maybeSingle(),
      supabase.from('profiles').select('id').eq('role', 'owner'),
    ])
    const s = sender as { display_name: string; contact_id: string | null; contact: { name: string } | null } | null
    const c = conv as { title: string; account_id: string | null } | null

    let contactId = s?.contact_id ?? null
    if (!contactId) {
      const { data } = await supabase
        .from('whatsapp_participants')
        .select('contact_id')
        .eq('conversation_id', conversationId)
        .not('contact_id', 'is', null)
        .limit(1)
      contactId = (data?.[0] as { contact_id: string } | undefined)?.contact_id ?? null
    }
    const url = contactId ? `/crm/contacts/${contactId}` : c?.account_id ? `/crm/accounts/${c.account_id}` : '/crm/contacts'

    const who = s?.contact?.name || s?.display_name || msg.sender.name || 'Someone'
    const channel = CHANNEL_LABELS[msg.channel]
    const title = msg.isGroup ? `${c?.title || msg.chatName || `${channel} group`}` : who
    const body = msg.isGroup ? `${who}: ${previewText(msg)}` : previewText(msg)

    await Promise.all(
      ((owners ?? []) as Array<{ id: string }>).map((o) =>
        pushToUser(o.id, {
          title: `${channel} · ${title}`,
          body,
          url,
          tag: `${msg.channel === 'linkedin' ? 'li' : 'wa'}:${conversationId}`,
          category: msg.channel === 'linkedin' ? 'push_linkedin' : 'push_whatsapp',
        })
      )
    )
  } catch (err) {
    console.error('Chat notify failed:', err instanceof Error ? err.message : err)
  }
}
