import { describe, expect, it } from 'vitest'
import { computeSignature, validateLeadPayload, verifyLeadSignature } from './engineer-os-webhook'

const SECRET = 'test-secret'
const NOW = 1_764_500_000

const callRequest = {
  event: 'lead.created',
  version: 1,
  kind: 'call_request',
  id: 'call_request:0b6f2a6e-1c1e-4c2a-9a55-0d7b7f1f3c11',
  occurred_at: '2026-11-30T10:00:00.000Z',
  product: 'engineer_os',
  account: { name: 'Dave (Plumbing, sole trader)', trade: 'Plumbing' },
  contact: { first_name: 'Dave', full_name: null, mobile_e164: '+447700900123', email: null },
  source: 'social/tiktok_first_job',
  pipeline_stage: 'demo_booked',
  note: 'Requested a 10-minute set-up call from /solo.',
  attribution: { utm_source: 'tiktok' },
}

describe('verifyLeadSignature', () => {
  const body = JSON.stringify(callRequest)
  const sig = computeSignature(body, SECRET, NOW)

  it('accepts a fresh, correctly signed body', () => {
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: String(NOW), signature: sig, nowSeconds: NOW + 30 })).toEqual({ ok: true })
  })

  it('matches the engineer-os sender format exactly', () => {
    // sha256=<hex of HMAC("<ts>.<body>")>
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/)
  })

  it('rejects a tampered body', () => {
    const r = verifyLeadSignature({ body: body.replace('Dave', 'Evil'), secret: SECRET, timestamp: String(NOW), signature: sig, nowSeconds: NOW })
    expect(r).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('rejects the wrong secret', () => {
    const r = verifyLeadSignature({ body, secret: 'other', timestamp: String(NOW), signature: sig, nowSeconds: NOW })
    expect(r).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('rejects a timestamp older or newer than five minutes', () => {
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: String(NOW), signature: sig, nowSeconds: NOW + 301 })).toEqual({ ok: false, reason: 'stale' })
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: String(NOW), signature: sig, nowSeconds: NOW - 301 })).toEqual({ ok: false, reason: 'stale' })
  })

  it('rejects a signature made for a different timestamp', () => {
    const r = verifyLeadSignature({ body, secret: SECRET, timestamp: String(NOW + 1), signature: sig, nowSeconds: NOW })
    expect(r).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('rejects missing or malformed headers without throwing', () => {
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: null, signature: sig, nowSeconds: NOW })).toEqual({ ok: false, reason: 'missing' })
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: 'abc', signature: sig, nowSeconds: NOW })).toEqual({ ok: false, reason: 'missing' })
    expect(verifyLeadSignature({ body, secret: SECRET, timestamp: String(NOW), signature: 'sha256=short', nowSeconds: NOW })).toEqual({ ok: false, reason: 'bad_signature' })
  })
})

describe('validateLeadPayload', () => {
  it('accepts a call request and a trial signup', () => {
    expect('payload' in validateLeadPayload(callRequest)).toBe(true)
    const trial = {
      ...callRequest,
      kind: 'trial_signup',
      id: 'trial_signup:5d1c3a2b-9e8f-4a7b-8c6d-1e2f3a4b5c6d',
      pipeline_stage: 'trial',
      account: { name: 'Smith Heating Ltd', trade: 'Heating & Gas' },
      contact: { first_name: 'Jo', full_name: 'Jo Smith', mobile_e164: null, email: 'jo@example.com' },
    }
    expect('payload' in validateLeadPayload(trial)).toBe(true)
  })

  it('refuses a call request with no mobile', () => {
    const r = validateLeadPayload({ ...callRequest, contact: { ...callRequest.contact, mobile_e164: null } })
    expect(r).toEqual({ error: 'call_request needs contact.mobile_e164' })
  })

  it('refuses an id that does not match the kind', () => {
    const r = validateLeadPayload({ ...callRequest, id: 'trial_signup:0b6f2a6e-1c1e-4c2a-9a55-0d7b7f1f3c11' })
    expect(r).toEqual({ error: 'invalid id' })
  })

  it('refuses a non-UK or malformed mobile', () => {
    expect(validateLeadPayload({ ...callRequest, contact: { ...callRequest.contact, mobile_e164: '+15551234567' } })).toHaveProperty('error')
  })

  it('refuses other products, events and versions', () => {
    expect(validateLeadPayload({ ...callRequest, product: 'mvp_cricket' })).toEqual({ error: 'unsupported product' })
    expect(validateLeadPayload({ ...callRequest, event: 'lead.deleted' })).toEqual({ error: 'unsupported event' })
    expect(validateLeadPayload({ ...callRequest, version: 2 })).toEqual({ error: 'unsupported version' })
  })
})
