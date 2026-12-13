// Channel-agnostic shapes for the messaging bridge. A provider (self-hosted
// WAHA for WhatsApp today) turns its payloads into InboundMessage; ingest
// matches the people to CRM contacts; a per-channel sink stores the message.
// LinkedIn and Instagram plug in with a provider adapter and a sink.

export type MessagingChannel = 'whatsapp' | 'linkedin' | 'instagram'
export type MessagingAccountStatus = 'pending' | 'connected' | 'reconnect' | 'error' | 'disconnected'

export const CHANNEL_LABELS: Record<MessagingChannel, string> = {
  whatsapp: 'WhatsApp',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
}

export interface MessagingAccount {
  id: string
  provider: 'waha' | 'unipile'
  channel: MessagingChannel
  external_account_id: string | null
  label: string | null
  handle: string | null
  self_provider_id: string | null
  status: MessagingAccountStatus
  status_detail: string | null
  connected_by: string | null
  last_event_at: string | null
  last_backfill_at: string | null
  created_at: string
  updated_at: string
}

export interface MessagingIdentity {
  id: string
  channel: MessagingChannel
  identifier: string
  provider_id: string | null
  display_name: string | null
  phone: string | null
  contact_id: string | null
  matched_by: 'phone' | 'manual' | null
  ignored: boolean
  account_id: string | null
  last_chat_id: string | null
  message_count: number
  last_seen_at: string | null
  created_at: string
  updated_at: string
}

/** Someone in a chat, as the provider describes them. */
export interface Party {
  providerId: string
  name: string | null
  /** E.164 when the channel exposes a number (WhatsApp), else null. */
  phone: string | null
  profileUrl: string | null
  isSelf: boolean
}

export interface InboundAttachment {
  type: string
  name: string | null
}

export interface InboundMessage {
  channel: MessagingChannel
  /** Provider account id (the WAHA session name). */
  externalAccountId: string
  kind: 'new' | 'edited' | 'deleted'
  chatId: string
  chatName: string | null
  isGroup: boolean
  messageId: string
  text: string | null
  attachments: InboundAttachment[]
  occurredAt: string
  fromSelf: boolean
  sender: Party
  /** Everyone in the chat that we know of, self included when known. */
  attendees: Party[]
}

/** A party matched (or not) to a CRM contact. */
export interface ResolvedParty extends Party {
  identifier: string
  contactId: string | null
  contactName: string | null
  accountId: string | null
  ignored: boolean
}
