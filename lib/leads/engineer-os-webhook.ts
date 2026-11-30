import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Inbound lead webhook from engineeros.uk (call requests from /solo and new
 * trial signups). The sender is lib/leads/trailhead.ts in the engineer-os repo:
 *
 *   X-Trailhead-Timestamp: <unix seconds>
 *   X-Trailhead-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
 *
 * keyed with ENGINEER_OS_LEAD_WEBHOOK_SECRET (the same value the sender holds
 * as TRAILHEAD_OS_LEAD_WEBHOOK_SECRET). The HMAC is checked over the exact
 * bytes received, in constant time, and timestamps more than five minutes
 * from now are refused so a captured request cannot be replayed later.
 * Replays inside the window are harmless: ingest_engineer_os_lead() is
 * idempotent on the payload id.
 */

export const MAX_SKEW_SECONDS = 5 * 60

export type VerifyResult = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'bad_signature' }

export function computeSignature(body: string, secret: string, timestamp: string | number): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

export function verifyLeadSignature(input: {
  body: string
  secret: string
  timestamp: string | null
  signature: string | null
  nowSeconds?: number
}): VerifyResult {
  const { body, secret, timestamp, signature } = input
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'missing' }
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return { ok: false, reason: 'stale' }
  const expected = Buffer.from(computeSignature(body, secret, timestamp))
  const given = Buffer.from(signature.trim())
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'bad_signature' }
  return { ok: true }
}


export type EngineerOsLeadPayload = {
  event: 'lead.created'
  version: number
  kind: 'call_request' | 'trial_signup'
  id: string
  occurred_at: string
  product: 'engineer_os'
  account: { name: string; trade: string | null }
  contact: { first_name: string; full_name: string | null; mobile_e164: string | null; email: string | null }
  source: string
  pipeline_stage: 'demo_booked' | 'trial'
  note: string
  consent_text?: string | null
  attribution: Record<string, string | null>
}

const ID_RE = /^(call_request|trial_signup):[0-9a-f-]{36}$/i
const E164_UK_MOBILE = /^\+447\d{9}$/

/** Shape check before the payload reaches the database. Returns an error message or null. */
export function validateLeadPayload(raw: unknown): { payload: EngineerOsLeadPayload } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'body must be a JSON object' }
  const p = raw as Partial<EngineerOsLeadPayload>
  if (p.event !== 'lead.created') return { error: 'unsupported event' }
  if (p.version !== 1) return { error: 'unsupported version' }
  if (p.product !== 'engineer_os') return { error: 'unsupported product' }
  if (p.kind !== 'call_request' && p.kind !== 'trial_signup') return { error: 'unsupported kind' }
  if (typeof p.id !== 'string' || !ID_RE.test(p.id) || !p.id.startsWith(`${p.kind}:`)) return { error: 'invalid id' }
  if (typeof p.occurred_at !== 'string' || Number.isNaN(Date.parse(p.occurred_at))) return { error: 'invalid occurred_at' }
  const c = p.contact
  if (!c || typeof c !== 'object') return { error: 'contact is required' }
  if (typeof c.first_name !== 'string' || !c.first_name.trim()) return { error: 'contact.first_name is required' }
  if (c.mobile_e164 != null && (typeof c.mobile_e164 !== 'string' || !E164_UK_MOBILE.test(c.mobile_e164))) {
    return { error: 'contact.mobile_e164 must be a UK mobile in E.164' }
  }
  if (p.kind === 'call_request' && !c.mobile_e164) return { error: 'call_request needs contact.mobile_e164' }
  if (c.email != null && (typeof c.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))) {
    return { error: 'contact.email is invalid' }
  }
  if (!p.account || typeof p.account.name !== 'string' || !p.account.name.trim()) return { error: 'account.name is required' }
  return { payload: p as EngineerOsLeadPayload }
}
