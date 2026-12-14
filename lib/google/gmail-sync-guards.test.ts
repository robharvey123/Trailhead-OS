import { describe, expect, it } from 'vitest'
import { goneLabels, goneLimitExceeded, isStalled, mailSyncTokens, STALL_MS } from './gmail-sync-guards'

describe('mailSyncTokens', () => {
  const rob = 'user-rob'
  it('syncs only the earliest connection per person (14 Dec: personal Gmail added for calendar)', () => {
    const tokens = [
      { id: 'business', user_id: rob, created_at: '2026-06-01T20:59:32Z' },
      { id: 'personal', user_id: rob, created_at: '2026-12-14T16:06:56Z' },
      { id: 'fran', user_id: 'user-fran', created_at: '2026-12-09T10:00:00Z' },
    ]
    expect(mailSyncTokens(tokens).map((t) => t.id).sort()).toEqual(['business', 'fran'])
  })

  it('respects mail_sync = false and falls through to the next connection', () => {
    const tokens = [
      { id: 'a', user_id: 'u', created_at: '2026-01-01T00:00:00Z', mail_sync: false },
      { id: 'b', user_id: 'u', created_at: '2026-02-01T00:00:00Z' },
    ]
    expect(mailSyncTokens(tokens).map((t) => t.id)).toEqual(['b'])
  })

  it('treats legacy rows with no user as one person', () => {
    const tokens = [
      { id: 'old', user_id: null, created_at: '2026-01-01T00:00:00Z' },
      { id: 'older2', user_id: null, created_at: '2026-03-01T00:00:00Z' },
    ]
    expect(mailSyncTokens(tokens).map((t) => t.id)).toEqual(['old'])
  })
})

describe('goneLimitExceeded', () => {
  it('lets a few real deletions through', () => {
    expect(goneLimitExceeded(3, 3)).toBe(false)
    expect(goneLimitExceeded(10, 200)).toBe(false)
  })
  it('stops a mass "not found" run', () => {
    expect(goneLimitExceeded(26, 1000)).toBe(true)
    expect(goneLimitExceeded(150, 160)).toBe(true)
    expect(goneLimitExceeded(12, 20)).toBe(true)
  })
})

describe('goneLabels', () => {
  it('drops inbox and unread and adds trash once', () => {
    expect(goneLabels(['INBOX', 'UNREAD', 'IMPORTANT', 'TRASH'])).toEqual(['IMPORTANT', 'TRASH'])
  })
})

describe('isStalled', () => {
  const now = Date.parse('2026-12-14T18:00:00Z')
  it('is false when recent or never synced', () => {
    expect(isStalled(new Date(now - 5 * 60_000).toISOString(), now)).toBe(false)
    expect(isStalled(null, now)).toBe(false)
  })
  it('is true past the stall window', () => {
    expect(isStalled(new Date(now - STALL_MS - 1).toISOString(), now)).toBe(true)
  })
})
