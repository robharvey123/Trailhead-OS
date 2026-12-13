import { createHmac, timingSafeEqual } from 'crypto'
import { appOrigin } from '@/lib/site'

// WAHA (WhatsApp HTTP API, https://waha.devlike.pro) client. WAHA Core is free
// and self-hosted: it runs WhatsApp Web as a linked device on Rob's own server
// (Oracle Cloud free VM, see whatsapp-bridge setup steps). Core allows one
// session, named 'default'.
//
// Env (Vercel):
//   WAHA_URL             https://waha.trailheadholdings.uk (the server, behind Caddy TLS)
//   WAHA_API_KEY         the WAHA_API_KEY set on the server
//   WAHA_WEBHOOK_SECRET  HMAC key WAHA signs webhooks with (X-Webhook-Hmac, sha512)
//   WAHA_SESSION         optional, defaults to 'default'

export const WAHA_EVENTS = ['message.any', 'message.edited', 'message.revoked', 'session.status']

export function wahaConfigured(): boolean {
  return Boolean(process.env.WAHA_URL && process.env.WAHA_API_KEY && process.env.WAHA_WEBHOOK_SECRET)
}

export function wahaSession(): string {
  return process.env.WAHA_SESSION || 'default'
}

export function wahaWebhookUrl(): string {
  return `${appOrigin()}/api/webhooks/waha`
}

/** X-Webhook-Hmac is the hex sha512 HMAC of the raw body with our key. */
export function verifyWahaSignature(rawBody: string, signature: string | null, secret: string | null | undefined): boolean {
  if (!secret || !signature) return false
  const expected = createHmac('sha512', secret).update(rawBody, 'utf8').digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signature.trim().toLowerCase(), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

export class WahaError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, accept = 'application/json'): Promise<T> {
  const base = (process.env.WAHA_URL || '').trim().replace(/\/+$/, '')
  const key = process.env.WAHA_API_KEY
  if (!base || !key) throw new Error('WAHA_URL and WAHA_API_KEY are not set')
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'X-Api-Key': key, accept, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  if (!res.ok) {
    const detail = json && typeof json === 'object' ? (json as Record<string, unknown>).message ?? (json as Record<string, unknown>).error : null
    throw new WahaError(`WAHA ${method} ${path} failed (${res.status})${detail ? `: ${String(detail)}` : ''}`, res.status)
  }
  return json as T
}

const s = () => encodeURIComponent(wahaSession())

// ── Session ────────────────────────────────────────────────────────────────

export type WahaStatus = 'STOPPED' | 'STARTING' | 'SCAN_QR_CODE' | 'WORKING' | 'FAILED' | string

export interface WahaSessionInfo {
  name: string
  status: WahaStatus
  me?: { id?: string; pushName?: string } | null
  engine?: { engine?: string } | null
}

function sessionConfig() {
  return {
    webhooks: [
      {
        url: wahaWebhookUrl(),
        events: WAHA_EVENTS,
        hmac: { key: process.env.WAHA_WEBHOOK_SECRET },
        retries: { policy: 'exponential', delaySeconds: 2, attempts: 5 },
      },
    ],
  }
}

export async function getSession(): Promise<WahaSessionInfo | null> {
  try {
    return await call<WahaSessionInfo>('GET', `/api/sessions/${s()}`)
  } catch (err) {
    if (err instanceof WahaError && err.status === 404) return null
    throw err
  }
}

/** Create or update the session with our webhook, and start it. Idempotent. */
export async function ensureSessionStarted(): Promise<WahaSessionInfo> {
  const existing = await getSession()
  if (!existing) {
    return call<WahaSessionInfo>('POST', '/api/sessions', { name: wahaSession(), start: true, config: sessionConfig() })
  }
  // PUT restarts a running session, so only when the webhook is not ours yet.
  const cfg = (existing as unknown as { config?: { webhooks?: Array<{ url?: string }> } }).config
  if (!cfg?.webhooks?.some((w) => w.url === wahaWebhookUrl())) {
    await call('PUT', `/api/sessions/${s()}`, { name: wahaSession(), config: sessionConfig() })
  }
  if (existing.status === 'STOPPED' || existing.status === 'FAILED') {
    await call('POST', `/api/sessions/${s()}/start`)
  }
  return (await getSession()) ?? existing
}

/** The QR to scan, as a data URL, or null when the session is not waiting for one. */
export async function getQrDataUrl(): Promise<string | null> {
  try {
    const r = await call<{ mimetype?: string; data?: string }>('GET', `/api/${s()}/auth/qr`, undefined, 'application/json')
    return r?.data ? `data:${r.mimetype || 'image/png'};base64,${r.data}` : null
  } catch (err) {
    if (err instanceof WahaError && (err.status === 422 || err.status === 404 || err.status === 400)) return null
    throw err
  }
}

/** Log the phone out (the linked device disappears) and stop the session. */
export async function logoutSession(): Promise<void> {
  try {
    await call('POST', `/api/sessions/${s()}/logout`)
  } catch (err) {
    if (!(err instanceof WahaError && err.status === 404)) throw err
  }
  try {
    await call('POST', `/api/sessions/${s()}/stop`)
  } catch {
    // Already stopped.
  }
}

// ── LIDs: WhatsApp's privacy ids, resolved to phone numbers ────────────────

export async function phoneForLid(lid: string): Promise<string | null> {
  try {
    const r = await call<{ lid?: string; pn?: string | null }>('GET', `/api/${s()}/lids/${encodeURIComponent(lid.split('@')[0])}`)
    return r?.pn ?? null
  } catch {
    return null
  }
}

export async function lidForPhone(digits: string): Promise<string | null> {
  try {
    const r = await call<{ lid?: string | null }>('GET', `/api/${s()}/lids/pn/${encodeURIComponent(digits)}`)
    return r?.lid ?? null
  } catch {
    return null
  }
}

// ── Chats and messages (history pull) ──────────────────────────────────────

export interface WahaChat {
  id: string | { _serialized?: string }
  name?: string | null
  conversationTimestamp?: number | null
  timestamp?: number | null
}

export async function listChats(limit = 50, offset = 0): Promise<WahaChat[]> {
  const q = new URLSearchParams({ limit: String(limit), offset: String(offset), sortBy: 'conversationTimestamp', sortOrder: 'desc' })
  const r = await call<WahaChat[] | { chats?: WahaChat[] }>('GET', `/api/${s()}/chats?${q}`)
  return Array.isArray(r) ? r : r?.chats ?? []
}

export async function listChatMessages(chatId: string, limit = 100): Promise<Record<string, unknown>[]> {
  const q = new URLSearchParams({ limit: String(limit), downloadMedia: 'false' })
  const r = await call<Record<string, unknown>[]>('GET', `/api/${s()}/chats/${encodeURIComponent(chatId)}/messages?${q}`)
  return Array.isArray(r) ? r : []
}

export async function groupSubject(groupId: string): Promise<string | null> {
  try {
    const r = await call<{ subject?: string; name?: string }>('GET', `/api/${s()}/groups/${encodeURIComponent(groupId)}`)
    return r?.subject || r?.name || null
  } catch {
    return null
  }
}

// ── Sending (one chat per call; there is no bulk send) ─────────────────────

/** Send one text to one chat. Returns WAHA's message object (its id shape varies by engine). */
export async function sendText(chatId: string, text: string): Promise<Record<string, unknown>> {
  const r = await call<Record<string, unknown> | null>('POST', '/api/sendText', { session: wahaSession(), chatId, text })
  return r && typeof r === 'object' ? r : {}
}

/** Whether a number is on WhatsApp, and its phone chat id when WAHA gives one. */
export async function checkNumber(digits: string): Promise<{ exists: boolean; pn: string | null }> {
  const q = new URLSearchParams({ phone: digits, session: wahaSession() })
  const r = await call<{ numberExists?: boolean; pn?: string | null; chatId?: string | null }>('GET', `/api/contacts/check-exists?${q}`)
  const pn = r?.pn || (r?.chatId && !r.chatId.endsWith('@lid') ? r.chatId : null)
  return { exists: Boolean(r?.numberExists), pn }
}
