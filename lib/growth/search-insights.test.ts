import { describe, expect, it } from 'vitest'
import {
  aggregate,
  bandFor,
  buildWindows,
  cannibalisation,
  duplicateHosts,
  latestDate,
  movers,
  overlaySeries,
  pctChange,
  positionBands,
  strikingDistance,
  windowTotals,
  type QueryPageRow,
} from './search-insights'

const row = (date: string, query: string, page: string, clicks: number, impressions: number, position: number): QueryPageRow => ({
  date,
  query,
  page,
  clicks,
  impressions,
  position,
})

describe('buildWindows', () => {
  it('anchors on the latest data date and puts the prior window directly before', () => {
    const w = buildWindows('2026-12-13', 28)
    expect(w.current).toEqual({ from: '2026-11-16', to: '2026-12-13' })
    expect(w.prior).toEqual({ from: '2026-10-19', to: '2026-11-15' })
  })
})

describe('windowTotals', () => {
  it('weights position by impressions and computes CTR', () => {
    const daily = [
      { date: '2026-12-01', clicks: 1, impressions: 10, position: 5 },
      { date: '2026-12-02', clicks: 0, impressions: 30, position: 15 },
      { date: '2026-10-01', clicks: 9, impressions: 9, position: 1 },
    ]
    const t = windowTotals(daily, { from: '2026-11-16', to: '2026-12-13' })
    expect(t).toEqual({ clicks: 1, impressions: 40, ctr: 0.025, position: 12.5 })
    expect(latestDate(daily)).toBe('2026-12-02')
  })

  it('returns null CTR and position with no impressions', () => {
    expect(windowTotals([], { from: '2026-01-01', to: '2026-01-02' })).toEqual({
      clicks: 0,
      impressions: 0,
      ctr: null,
      position: null,
    })
  })
})

describe('pctChange', () => {
  it('handles a zero base', () => {
    expect(pctChange(5, 0)).toBeNull()
    expect(pctChange(4530, 1700)).toBe(166.5)
  })
})

describe('aggregate and movers', () => {
  const w = buildWindows('2026-12-13', 28)
  const rows = [
    row('2026-12-01', 'servicem8 alternatives', '/a', 0, 40, 16),
    row('2026-11-01', 'servicem8 alternatives', '/a', 0, 40, 64),
    row('2026-12-01', 'joblogic alternative', '/b', 0, 50, 24),
    row('2026-11-01', 'joblogic alternative', '/b', 1, 50, 14),
    row('2026-12-01', 'engineer tracker', '/c', 0, 70, 13),
    row('2026-11-01', 'old query', '/d', 0, 30, 9),
    row('2026-12-02', 'tiny', '/e', 0, 1, 2),
    row('2026-11-02', 'tiny', '/e', 0, 1, 90),
  ]

  it('aggregates per query inside the window only', () => {
    const agg = aggregate(rows, 'query', w.current)
    expect(agg.get('servicem8 alternatives')).toMatchObject({ impressions: 40, position: 16 })
    expect(agg.has('old query')).toBe(false)
  })

  it('sorts up, down, new and lost and ignores tiny samples', () => {
    const m = movers(rows, 'query', w)
    expect(m.up.map((x) => x.key)).toEqual(['servicem8 alternatives'])
    expect(m.up[0].positionGain).toBe(48)
    expect(m.down.map((x) => x.key)).toEqual(['joblogic alternative'])
    expect(m.down[0].positionGain).toBe(-10)
    expect(m.new.map((x) => x.key)).toEqual(['engineer tracker'])
    expect(m.lost.map((x) => x.key)).toEqual(['old query'])
  })
})

describe('strikingDistance', () => {
  it('keeps positions 4 to 20 and ranks by estimated upside', () => {
    const w = buildWindows('2026-12-13', 28)
    const rows = [
      row('2026-12-01', 'a', '/a', 0, 100, 6),
      row('2026-12-01', 'b', '/b', 0, 500, 15),
      row('2026-12-01', 'c', '/c', 0, 900, 2),
      row('2026-12-01', 'd', '/d', 0, 900, 40),
    ]
    const s = strikingDistance(rows, w.current, 28)
    expect(s.map((x) => x.key)).toEqual(['b', 'a'])
    expect(s[0].upside).toBeGreaterThan(0)
  })
})

describe('cannibalisation', () => {
  it('flags a query split across two pages', () => {
    const w = buildWindows('2026-12-13', 28)
    const rows = [
      row('2026-12-01', 'joblogic alternative', 'https://x.uk/compare/joblogic-alternative', 0, 60, 13),
      row('2026-12-01', 'joblogic alternative', 'https://x.uk/blog/joblogic-alternatives-uk', 0, 30, 8),
      row('2026-12-01', 'joblogic alternative', 'https://x.uk/', 0, 2, 40),
      row('2026-12-01', 'solo', 'https://x.uk/solo', 0, 90, 5),
    ]
    const c = cannibalisation(rows, w.current)
    expect(c).toHaveLength(1)
    expect(c[0].query).toBe('joblogic alternative')
    expect(c[0].pages.map((p) => p.page)).toHaveLength(2)
  })
})

describe('positionBands', () => {
  it('counts queries per band in both windows', () => {
    const w = buildWindows('2026-12-13', 28)
    const rows = [
      row('2026-12-01', 'a', '/a', 0, 10, 2),
      row('2026-12-01', 'b', '/b', 0, 10, 12),
      row('2026-11-01', 'a', '/a', 0, 10, 8),
    ]
    const bands = positionBands(rows, w)
    expect(bands.find((b) => b.band === '1 to 3')).toEqual({ band: '1 to 3', current: 1, prior: 0 })
    expect(bands.find((b) => b.band === '4 to 10')).toEqual({ band: '4 to 10', current: 0, prior: 1 })
    expect(bandFor(10.4)).toBe('4 to 10')
    expect(bandFor(51)).toBe('51+')
  })
})

describe('overlaySeries', () => {
  it('fills every day of the window and lines up the prior period', () => {
    const w = buildWindows('2026-12-13', 28)
    const s = overlaySeries(
      [
        { date: '2026-11-16', clicks: 2, impressions: 20, position: 9 },
        { date: '2026-10-19', clicks: 1, impressions: 10, position: 12 },
      ],
      w
    )
    expect(s).toHaveLength(28)
    expect(s[0]).toMatchObject({ day: 1, clicks: 2, priorClicks: 1, priorDate: '2026-10-19' })
    expect(s[1]).toMatchObject({ clicks: 0, position: null })
  })
})

describe('duplicateHosts', () => {
  it('spots the same path on www and bare hosts', () => {
    expect(
      duplicateHosts(['https://www.addshutters.co.uk/', 'https://addshutters.co.uk/', 'https://www.addshutters.co.uk/areas/essex/'])
    ).toEqual(['/'])
  })
})

describe('normaliseDaily', () => {
  it('turns PostgREST numeric strings into numbers', async () => {
    const { normaliseDaily } = await import('./search-insights')
    expect(normaliseDaily([{ date: '2026-12-01', clicks: 1, impressions: 35, position: '11.7' }])).toEqual([
      { date: '2026-12-01', clicks: 1, impressions: 35, position: 11.7 },
    ])
  })
})
