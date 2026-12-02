import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { RFI_TOKEN_PATTERN, defaultExpiry, generateRfiToken, hashIp, hashRfiToken, isRfiToken, linkIsLive } from '@/lib/rfi/token'

describe('RFI tokens', () => {
  it('generates 43-character url-safe tokens that never repeat', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const t = generateRfiToken()
      expect(t).toMatch(RFI_TOKEN_PATTERN)
      seen.add(t)
    }
    expect(seen.size).toBe(200)
  })

  it('stores a sha256 hex hash, never the token', () => {
    const t = generateRfiToken()
    const h = hashRfiToken(t)
    expect(h).toBe(createHash('sha256').update(t).digest('hex'))
    expect(h).toHaveLength(64)
    expect(h).not.toContain(t)
    expect(hashRfiToken(t)).toBe(h)
  })

  it('rejects anything that is not token shaped, including uuids', () => {
    expect(isRfiToken('a'.repeat(43))).toBe(true)
    expect(isRfiToken('0b8e7c1e-6f3a-4c0a-9a55-2d6b1b6a9c11')).toBe(false)
    expect(isRfiToken('a'.repeat(42))).toBe(false)
    expect(isRfiToken('a'.repeat(42) + '/')).toBe(false)
    expect(isRfiToken(null)).toBe(false)
  })

  it('hashes IPs without keeping them', () => {
    expect(hashIp('203.0.113.9')).not.toContain('203.0.113.9')
    expect(hashIp('203.0.113.9')).toBe(hashIp('203.0.113.9'))
  })

  it('expires links after 30 days by default', () => {
    const from = new Date('2026-12-01T10:00:00Z')
    expect(new Date(defaultExpiry(from)).getTime() - from.getTime()).toBe(30 * 24 * 60 * 60 * 1000)
  })

  describe('linkIsLive', () => {
    const token = generateRfiToken()
    const now = new Date('2026-12-02T12:00:00Z')
    const row = { token_hash: hashRfiToken(token), token_expires_at: '2026-12-30T00:00:00Z', revoked_at: null, status: 'sent' }

    it('passes a matching, unexpired, unrevoked, sent link', () => {
      expect(linkIsLive(row, token, now)).toBe(true)
      expect(linkIsLive({ ...row, status: 'submitted' }, token, now)).toBe(true)
    })
    it('fails a wrong token', () => expect(linkIsLive(row, generateRfiToken(), now)).toBe(false))
    it('fails a revoked link', () => expect(linkIsLive({ ...row, revoked_at: '2026-12-01T00:00:00Z' }, token, now)).toBe(false))
    it('fails an expired link', () => expect(linkIsLive({ ...row, token_expires_at: '2026-12-02T11:59:59Z' }, token, now)).toBe(false))
    it('fails draft and closed requests', () => {
      expect(linkIsLive({ ...row, status: 'draft' }, token, now)).toBe(false)
      expect(linkIsLive({ ...row, status: 'closed' }, token, now)).toBe(false)
    })
    it('fails a row with no link', () => {
      expect(linkIsLive({ ...row, token_hash: null }, token, now)).toBe(false)
      expect(linkIsLive(null, token, now)).toBe(false)
    })
  })
})
