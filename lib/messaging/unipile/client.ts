import { appOrigin } from '@/lib/site'
import type { MessagingChannel } from '../types'

// Unipile REST client (https://developer.unipile.com). One API key for the
// whole workspace; every connected account (WhatsApp number, LinkedIn login,
// Instagram account) is addressed by its account_id.
//
// Env (Vercel):
//   UNIPILE_DSN             host:port from the Unipile dashboard, e.g. api8.unipile.com:13851
//   UNIPILE_API_KEY         access token from the Unipile dashboard
//   UNIPILE_WEBHOOK_SECRET  any long random string; Unipile echoes it back in the
//                           Unipile-Auth header on every webhook

export const UNIPILE_PROVIDER: Record<MessagingChannel, string> = {
  whatsapp: 'WHATSAPP',
  linkedin: 'LINKEDIN',
  instagram: 'INSTAGRAM',
}

export function channelFromProvider(type: string | null | undefined): MessagingChannel | null {
  switch ((type ?? '').toUpperCase()) {
    case 'WHATSAPP':
      return 'whatsapp'
    case 'LINKEDIN':
      return 'linkedin'
    case 'INSTAGRAM':
      return 'instagram'
    default:
      return null
  }
}

export function unipileConfigured(): boolean {
  return Boolean(process.env.UNIPILE_DSN && process.env.UNIPILE_API_KEY && process.env.UNIPILE_WEBHOOK_SECRET)
}

export function unipileWebhookSecret(): string | null {
  return process.env.UNIPILE_WEBHOOK_SECRET || null
}

function baseUrl(): string {
  const dsn = (process.env.UNIPILE_DSN || '').trim().replace(/\/+$/, '')
  if (!dsn) throw new Error('UNIPILE_DSN is not set')
  return dsn.startsWith('http') ? dsn : `https://${dsn}`
}

export class UnipileError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const key = process.env.UNIPILE_API_KEY
  if (!key) throw new Error('UNIPILE_API_KEY is not set')
  const res = await fetch(`${baseUrl()}/api/v1${path}`, {
    method,
    headers: { 'X-API-KEY': key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const text = await res.text()
  const json = text ? (JSON.parse(text) as unknown) : null
  if (!res.ok) {
    const detail = json && typeof json === 'object' ? ((json as Record<string, unknown>).detail ?? (json as Record<string, unknown>).title ?? (json as Record<string, unknown>).message) : null
    throw new UnipileError(`Unipile ${method} ${path} failed (${res.status})${detail ? `: ${String(detail)}` : ''}`, res.status)
  }
  return json as T
}

// ── Hosted auth (the QR scan page) ─────────────────────────────────────────

export function webhookUrl(): string {
  return `${appOrigin()}/api/webhooks/unipile`
}

/** Hosted auth cannot send headers, so the secret rides in the query string. */
export function accountCallbackUrl(): string {
  const key = unipileWebhookSecret()
  if (!key) throw new Error('UNIPILE_WEBHOOK_SECRET is not set')
  return `${appOrigin()}/api/webhooks/unipile/account?key=${encodeURIComponent(key)}`
}

/**
 * A one-off link to Unipile's hosted page. For WhatsApp it shows the QR code
 * to scan from the phone (WhatsApp > Linked devices). `name` is our pending
 * messaging_accounts id; Unipile hands it back on the notify_url callback.
 */
export async function createHostedLink(opts: {
  channel: MessagingChannel
  pendingId: string
  reconnectAccountId?: string | null
}): Promise<string> {
  const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  const settingsUrl = `${appOrigin()}/settings/integrations`
  const body: Record<string, unknown> = {
    type: opts.reconnectAccountId ? 'reconnect' : 'create',
    providers: [UNIPILE_PROVIDER[opts.channel]],
    api_url: baseUrl(),
    expiresOn: expires,
    notify_url: accountCallbackUrl(),
    name: opts.pendingId,
    success_redirect_url: `${settingsUrl}?messaging=connected`,
    failure_redirect_url: `${settingsUrl}?messaging=failed`,
  }
  if (opts.reconnectAccountId) body.reconnect_account = opts.reconnectAccountId
  const res = await call<{ url?: string }>('POST', '/hosted/accounts/link', body)
  if (!res?.url) throw new Error('Unipile did not return a link')
  return res.url
}

// ── Accounts ───────────────────────────────────────────────────────────────

export interface UnipileAccount {
  id: string
  type?: string
  name?: string
  connection_params?: { im?: { phone_number?: string; username?: string; id?: string } } & Record<string, unknown>
  sources?: Array<{ id?: string; status?: string }>
}

export async function getAccount(accountId: string): Promise<UnipileAccount> {
  return call<UnipileAccount>('GET', `/accounts/${encodeURIComponent(accountId)}`)
}

export async function deleteAccount(accountId: string): Promise<void> {
  try {
    await call('DELETE', `/accounts/${encodeURIComponent(accountId)}`)
  } catch (err) {
    // Already gone on Unipile's side is fine.
    if (err instanceof UnipileError && err.status === 404) return
    throw err
  }
}

// ── Webhooks ───────────────────────────────────────────────────────────────

interface UnipileWebhook {
  id: string
  request_url?: string
  source?: string
}

/**
 * Make sure Unipile posts new messages and account status changes to us.
 * Idempotent: looks for existing webhooks on our URL first.
 */
export async function ensureWebhooks(): Promise<{ created: string[] }> {
  const secret = unipileWebhookSecret()
  if (!secret) throw new Error('UNIPILE_WEBHOOK_SECRET is not set')
  const url = webhookUrl()
  const list = await call<{ items?: UnipileWebhook[] }>('GET', '/webhooks')
  const have = new Set((list?.items ?? []).filter((w) => w.request_url === url).map((w) => w.source))
  const headers = [
    { key: 'Content-Type', value: 'application/json' },
    { key: 'Unipile-Auth', value: secret },
  ]
  const created: string[] = []
  if (!have.has('messaging')) {
    const messaging = { request_url: url, source: 'messaging', name: 'Trailhead OS messages', headers }
    try {
      await call('POST', '/webhooks', { ...messaging, events: ['message_received', 'message_edited', 'message_deleted'] })
    } catch (err) {
      // Older API versions reject the events list; the default is message_received.
      if (!(err instanceof UnipileError) || err.status !== 400) throw err
      await call('POST', '/webhooks', messaging)
    }
    created.push('messaging')
  }
  if (!have.has('account_status')) {
    await call('POST', '/webhooks', {
      request_url: url,
      source: 'account_status',
      name: 'Trailhead OS account status',
      headers,
    })
    created.push('account_status')
  }
  return { created }
}

// ── Chats and messages (history pull) ──────────────────────────────────────

export interface UnipileChat {
  id: string
  account_id?: string
  account_type?: string
  provider_id?: string
  attendee_provider_id?: string | null
  name?: string | null
  type?: number
  timestamp?: string | null
}

export interface UnipileAttendee {
  id: string
  provider_id?: string
  name?: string | null
  is_self?: number | boolean
  profile_url?: string | null
  specifics?: Record<string, unknown> | null
}

export interface UnipileMessage {
  id: string
  chat_id?: string
  provider_id?: string
  sender_id?: string
  sender_attendee_id?: string
  text?: string | null
  timestamp?: string
  is_sender?: number | boolean
  attachments?: Array<{ type?: string; file_name?: string | null; mimetype?: string | null }>
  deleted?: number | boolean
  edited?: number | boolean
  is_event?: number | boolean
  hidden?: number | boolean
}

export async function listChats(accountId: string, opts: { limit?: number; cursor?: string | null; after?: string | null } = {}) {
  const q = new URLSearchParams({ account_id: accountId, limit: String(opts.limit ?? 50) })
  if (opts.cursor) q.set('cursor', opts.cursor)
  if (opts.after) q.set('after', opts.after)
  return call<{ items?: UnipileChat[]; cursor?: string | null }>('GET', `/chats?${q}`)
}

export async function getChat(chatId: string) {
  return call<UnipileChat>('GET', `/chats/${encodeURIComponent(chatId)}`)
}

export async function listChatAttendees(chatId: string) {
  return call<{ items?: UnipileAttendee[] }>('GET', `/chats/${encodeURIComponent(chatId)}/attendees`)
}

export async function listChatMessages(chatId: string, opts: { limit?: number; after?: string | null } = {}) {
  const q = new URLSearchParams({ limit: String(opts.limit ?? 100) })
  if (opts.after) q.set('after', opts.after)
  return call<{ items?: UnipileMessage[]; cursor?: string | null }>('GET', `/chats/${encodeURIComponent(chatId)}/messages?${q}`)
}
