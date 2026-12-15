import { describe, expect, it } from 'vitest'
import {
  buildGap,
  estimateKeywordLookupUsd,
  estimateSnapshotUsd,
  fixFromKeyword,
  formatCostGbp,
  gscByQuery,
  isQuestion,
  mergeWithGsc,
  nearPageOne,
  normaliseDomain,
  opportunity,
  parseSeeds,
  stageFor,
} from './research'
import type { QueryPageRow } from './search-insights'

const row = (date: string, query: string, page: string, impressions: number, position: number, clicks = 0): QueryPageRow => ({
  date,
  query,
  page,
  impressions,
  position,
  clicks,
})

describe('normaliseDomain and parseSeeds', () => {
  it('strips scheme, www and path', () => {
    expect(normaliseDomain('https://www.Joblogic.com/pricing?x=1')).toBe('joblogic.com')
    expect(normaliseDomain(' servicem8.com ')).toBe('servicem8.com')
  })
  it('splits, dedupes and caps seeds at five', () => {
    expect(parseSeeds('Job Sheet App, job sheet app\nfield service software,a,b,c,d')).toEqual([
      'job sheet app',
      'field service software',
      'a',
      'b',
      'c',
    ])
  })
  it('spots questions', () => {
    expect(isQuestion('how to invoice a customer')).toBe(true)
    expect(isQuestion('invoice app')).toBe(false)
  })
})

describe('gscByQuery', () => {
  it('sums the last 28 days, weights position by impressions and picks the main page', () => {
    const rows = [
      row('2026-12-13', 'Job App', 'https://x.uk/a', 30, 10, 2),
      row('2026-12-13', 'job app', 'https://x.uk/b', 10, 20),
      row('2026-10-01', 'job app', 'https://x.uk/c', 999, 1),
    ]
    const q = gscByQuery(rows).get('job app')
    expect(q).toEqual({ clicks: 2, impressions: 40, position: 12.5, page: 'https://x.uk/a' })
  })
  it('is empty with no rows', () => {
    expect(gscByQuery([]).size).toBe(0)
  })
})

describe('stages and opportunity', () => {
  it('bands positions', () => {
    expect(stageFor(null)).toBe('not_ranking')
    expect(stageFor(2.4)).toBe('top3')
    expect(stageFor(9)).toBe('page_one')
    expect(stageFor(14)).toBe('nearly')
    expect(stageFor(40)).toBe('not_yet')
  })
  it('favours page two and easy keywords', () => {
    expect(opportunity(1000, 0, 'nearly')).toBe(1000)
    expect(opportunity(1000, 100, 'nearly')).toBe(300)
    expect(opportunity(1000, 0, 'top3')).toBe(100)
    expect(opportunity(null, 10, 'nearly')).toBe(0)
  })
})

describe('mergeWithGsc', () => {
  it('adds our position and sorts by opportunity, dropping duplicates', () => {
    const ours = new Map([['job app', { clicks: 1, impressions: 50, position: 14, page: 'https://x.uk/a' }]])
    const merged = mergeWithGsc(
      [
        { keyword: 'big hard', search_volume: 5000, keyword_difficulty: 90, cpc: 1, intent: null, origin: 'suggestion' },
        { keyword: 'Job App', search_volume: 2000, keyword_difficulty: 20, cpc: 2, intent: 'commercial', origin: 'seed' },
        { keyword: 'job app', search_volume: 2000, keyword_difficulty: 20, cpc: 2, intent: null, origin: 'related' },
      ],
      ours
    )
    expect(merged.map((m) => m.keyword)).toEqual(['job app', 'big hard'])
    expect(merged[0]).toMatchObject({ our_position: 14, stage: 'nearly', our_page: 'https://x.uk/a', origin: 'seed' })
    expect(merged[1].stage).toBe('not_ranking')
  })
})

describe('nearPageOne', () => {
  it('keeps 8 to 20 with enough impressions, most seen first', () => {
    const ours = new Map([
      ['a', { clicks: 0, impressions: 100, position: 12, page: null }],
      ['b', { clicks: 0, impressions: 300, position: 8, page: null }],
      ['c', { clicks: 0, impressions: 500, position: 4, page: null }],
      ['d', { clicks: 0, impressions: 5, position: 15, page: null }],
    ])
    expect(nearPageOne(ours).map((r) => r.keyword)).toEqual(['b', 'a'])
  })
})

describe('buildGap', () => {
  const comp = (domain: string, keyword: string, position: number, volume = 100) => ({
    competitor_domain: domain,
    keyword,
    position,
    url: `https://${domain}/p`,
    search_volume: volume,
    keyword_difficulty: 30,
  })
  it('keeps page-one competitor keywords we are not on page one for, shared ones first', () => {
    const ours = new Map([
      ['we win', { clicks: 5, impressions: 100, position: 3, page: null }],
      ['close', { clicks: 0, impressions: 40, position: 15, page: 'https://x.uk/close' }],
    ])
    const gap = buildGap(
      [
        comp('a.com', 'we win', 1),
        comp('a.com', 'close', 2, 50),
        comp('a.com', 'shared', 4, 10),
        comp('b.com', 'shared', 6, 10),
        comp('a.com', 'deep', 18),
        comp('untracked.com', 'other', 1),
      ],
      ours,
      ['a.com', 'www.b.com']
    )
    expect(gap.map((g) => g.keyword)).toEqual(['shared', 'close'])
    expect(gap[0].competitors.map((c) => c.domain)).toEqual(['a.com', 'b.com'])
    expect(gap[1]).toMatchObject({ our_position: 15, stage: 'nearly' })
  })
})

describe('fixFromKeyword', () => {
  it('lifts an existing page when we already show', () => {
    const fix = fixFromKeyword({
      keyword: 'job sheet app',
      search_volume: 1300,
      keyword_difficulty: 22,
      our_position: 14,
      our_page: 'https://www.engineeros.uk/features/job-sheets',
      competitors: [{ domain: 'joblogic.com', position: 3 }],
    })
    expect(fix.title).toBe('Lift "job sheet app" onto page one')
    expect(fix.target).toBe('/features/job-sheets')
    expect(fix.evidence).toBe('1,300 UK searches a month; difficulty 22/100; we sit at 14; joblogic.com is #3.')
  })
  it('asks for a new page when we do not show', () => {
    const fix = fixFromKeyword({ keyword: 'gas safe app', search_volume: null, keyword_difficulty: null, our_position: null, our_page: null })
    expect(fix.title).toBe('New page for "gas safe app"')
    expect(fix.target).toBe('new page')
    expect(fix.evidence).toBe('we do not show for it yet.')
  })
})

describe('costs', () => {
  it('prices a keyword lookup and a snapshot', () => {
    expect(estimateKeywordLookupUsd()).toBeCloseTo(0.012 * 3 + 251 * 0.00012, 6)
    expect(estimateSnapshotUsd(3)).toBeCloseTo(4 * (0.012 * 3 + 511 * 0.00012 + 0.02), 6)
  })
  it('shows pence', () => {
    expect(formatCostGbp(0.001)).toBe('under 1p')
    expect(formatCostGbp(0.066)).toBe('about 5p')
    expect(formatCostGbp(2)).toBe('about £1.58')
  })
})
