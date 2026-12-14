// Channel-agnostic shapes for the messaging bridge. A provider (self-hosted
// WAHA for WhatsApp, the Chrome extension for LinkedIn) turns its payloads
// into InboundMessage; ingest matches the people to CRM contacts; the chat
// sink stores the message.

export type MessagingChannel = 'whatsapp' | 'linkedin' | 'instagram'
export type MessagingAccountStatus = 'pending' | 'connected' | 'reconnect' | 'error' | 'disconnected'

export const CHANNEL_LABELS: Record<MessagingChannel, string> = {
  whatsapp: 'WhatsApp',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
}

export interface MessagingAccount {
  id: string
  provider: 'waha' | 'unipile' | 'extension'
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
  /** Extension bridge state (LinkedIn): sync token, own name. Never the token itself. */
  sync_state?: Record<string, unknown> | null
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
  matched_by: 'phone' | 'manual' | 'profile' | null
  ignored: boolean
  account_id: string | null
  last_chat_id: string | null
  /** LinkedIn profile URL and headline when the channel gives them. */
  profile_url?: string | null
  headline?: string | null
  /** Set when Rob links a LinkedIn person: the extension pulls that chat's history next run. */
  history_requested_at?: string | null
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
  /** LinkedIn vanity name (linkedin.com/in/<handle>) when known. */
  handle?: string | null
  /** LinkedIn headline, used as the role when Rob adds them as a contact. */
  headline?: string | null
  isSelf: boolean
}

export interface InboundAttachment {
  type: string
  name: string | null
}

export interface InboundMessage {
  channel: MessagingChannel
  /** Provider account id (the WAHA session name, or the LinkedIn member id). */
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
