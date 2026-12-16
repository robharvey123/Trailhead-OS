import { describe, expect, it, vi } from 'vitest'
import { bareHost, ga4Windows, matchPropertyByDomain, parsePropertyId } from './ga4'
import { eventLines, linesFor, pct, productSlugForDomain, totalsFor, type Ga4BreakdownRow } from './ga4-insights'

vi.mock('@/lib/supabase/service', () => ({ createClient: vi.fn() }))

describe('ga4Windows', () => {
  it('ends yesterday and compares 28 days with the 28 before', () => {
    expect(ga4Windows('2026-12-16')).toEqual({
      current: { from: '2026-11-18', to: '2026-12-15' },
      prior: { from: '2026-10-21', to: '2026-11-17' },
    })
  })
})

describe('property lookup', () => {
  it('reads every way Rob might paste the ID', () => {
    expect(parsePropertyId('412345678')).toBe('412345678')
    expect(parsePropertyId('properties/412345678')).toBe('412345678')
    expect(parsePropertyId('https://analytics.google.com/analytics/web/#/p412345678/reports/intelligenthome')).toBe('412345678')
    expect(parsePropertyId('G-ABC123')).toBeNull()
    expect(parsePropertyId('')).toBeNull()
  })

  it('matches a web stream to the site ignoring www and paths', () => {
    expect(bareHost('https://www.engineeros.uk/')).toBe('engineeros.uk')
    const streams = [
      { property: 'properties/1', uri: 'https://mvpgolf.app' },
      { property: 'properties/2', uri: 'https://www.engineeros.uk/' },
    ]
    expect(matchPropertyByDomain(streams, 'www.engineeros.uk')).toBe('2')
    expect(matchPropertyByDomain(streams, 'mvpgolf.app')).toBe('1')
    expect(matchPropertyByDomain(streams, 'brookwealdcc.co.uk')).toBeNull()
  })
})

const row = (p: Partial<Ga4BreakdownRow>): Ga4BreakdownRow => ({
  period: 'current',
  kind: 'channel',
  key: 'x',
  users: 0,
  new_users: 0,
  sessions: 0,
  engaged_sessions: 0,
  key_events: 0,
  event_count: 0,
  ...p,
})

describe('insights', () => {
  it('keeps a channel that lost all its traffic', () => {
    const lines = linesFor(
      [
        row({ key: 'Organic Search', sessions: 40, engaged_sessions: 20 }),
        row({ key: 'Organic Search', period: 'prior', sessions: 30 }),
        row({ key: 'Paid Social', period: 'prior', sessions: 12 }),
      ],
      'channel'
    )
    expect(lines.map((l) => [l.key, l.sessions, l.priorSessions])).toEqual([
      ['Organic Search', 40, 30],
      ['Paid Social', 0, 12],
    ])
    expect(lines[0].engagementRate).toBe(0.5)
  })

  it('puts key events first', () => {
    const lines = eventLines([
      row({ kind: 'event', key: 'cta_click', event_count: 50 }),
      row({ kind: 'event', key: 'early_access_submit', event_count: 3, key_events: 3 }),
    ])
    expect(lines[0]).toMatchObject({ name: 'early_access_submit', isKey: true })
  })

  it('works out rates from the summary', () => {
    const t = totalsFor(
      [{ period: 'current', date_from: 'a', date_to: 'b', users: 80, new_users: 70, sessions: 100, engaged_sessions: 55, engagement_rate: null, avg_session_seconds: 40, key_events: 4 }],
      'current'
    )
    expect(t.engagementRate).toBe(0.55)
    expect(t.keyEventRate).toBe(0.04)
    expect(totalsFor([], 'prior').sessions).toBe(0)
  })

  it('compares only with a base', () => {
    expect(pct(15, 10)).toBe(50)
    expect(pct(5, 0)).toBeNull()
  })

  it('maps product sites to their enquiries', () => {
    expect(productSlugForDomain('www.mvpcricket.app')).toBe('mvp-cricket')
    expect(productSlugForDomain('www.trailheadholdings.uk')).toBeNull()
  })
})
