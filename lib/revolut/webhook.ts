// Revolut webhook signature check. Pure, no IO.
//
// Headers: Revolut-Request-Timestamp (UNIX ms) and Revolut-Signature, one or
// more comma-separated "v1=<hex>" values (several while a secret is rotating).
// Signed payload: "v1.<timestamp>.<raw body>", HMAC-SHA256 with the signing secret.

import { createHmac, timingSafeEqual } from 'crypto'

const TOLERANCE_MS = 5 * 60 * 1000

export function verifyRevolutSignature(opts: {
  rawBody: string
  timestamp: string | null
  signature: string | null
  secret: string
  now?: number
}): boolean {
  const { rawBody, timestamp, signature, secret } = opts
  if (!timestamp || !signature || !secret) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts)) return false
  if (Math.abs((opts.now ?? Date.now()) - ts) > TOLERANCE_MS) return false

  const expected = Buffer.from(
    `v1=${createHmac('sha256', secret).update(`v1.${timestamp}.${rawBody}`).digest('hex')}`,
    'utf8'
  )
  return signature
    .split(',')
    .map((s) => Buffer.from(s.trim(), 'utf8'))
    .some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected))
}
