import { createHash, randomBytes } from 'node:crypto'

/**
 * Public RFI link tokens. Same strength as quote proposal tokens (32 random
 * bytes, base64url, 43 characters), but only the sha256 hash is stored: the
 * raw token is shown once when the link is created or regenerated.
 */

export const RFI_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const RFI_LINK_DEFAULT_DAYS = 30

export function isRfiToken(value: unknown): value is string {
  return typeof value === 'string' && RFI_TOKEN_PATTERN.test(value)
}

export function generateRfiToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashRfiToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** One-way hash of a client IP for the audit columns. Never stores the IP itself. */
export function hashIp(ip: string): string {
  return createHash('sha256').update(`rfi-ip:${ip}`, 'utf8').digest('hex').slice(0, 32)
}

export function defaultExpiry(from: Date = new Date(), days = RFI_LINK_DEFAULT_DAYS): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString()
}

export interface TokenGateRow {
  token_hash: string | null
  token_expires_at: string | null
  revoked_at: string | null
  status: string
}

/** Every public gate in one place. A row that fails any of them is treated exactly like an unknown token. */
export function linkIsLive(row: TokenGateRow | null | undefined, token: string, now: Date = new Date()): boolean {
  if (!row || !row.token_hash) return false
  if (row.token_hash !== hashRfiToken(token)) return false
  if (row.revoked_at) return false
  if (row.status === 'closed' || row.status === 'draft') return false
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() <= now.getTime()) return false
  return true
}
