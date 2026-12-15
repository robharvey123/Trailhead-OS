import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/google/oauth', () => ({
  GSC_SCOPE: 'scope',
  getAllGoogleTokens: vi.fn(),
  getAuthenticatedClientForToken: vi.fn(),
  markTokenNeedsReconnect: vi.fn(),
  tokenHasScope: vi.fn(),
}))
vi.mock('@/lib/growth/pages', () => ({ refreshRankingUrls: vi.fn() }))

import { pickTokenForProperty, type GscAccess } from './gsc'

const work = { id: 'work' }
const personal = { id: 'personal' }

describe('pickTokenForProperty', () => {
  const access: GscAccess = new Map([
    ['work', new Set(['sc-domain:brookwealdcc.co.uk', 'sc-domain:shared.uk'])],
    ['personal', new Set(['sc-domain:engineeros.uk', 'sc-domain:shared.uk'])],
  ])

  it('uses the account that can read the property, not the newest', () => {
    expect(pickTokenForProperty([work, personal], access, 'sc-domain:brookwealdcc.co.uk')).toBe(work)
    expect(pickTokenForProperty([work, personal], access, 'sc-domain:engineeros.uk')).toBe(personal)
  })

  it('prefers the newest account when both can read it', () => {
    expect(pickTokenForProperty([work, personal], access, 'sc-domain:shared.uk')).toBe(personal)
  })

  it('returns null when no account can read it', () => {
    expect(pickTokenForProperty([work, personal], access, 'sc-domain:mvpgolf.app')).toBeNull()
  })
})
