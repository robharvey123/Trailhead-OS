import { describe, expect, it } from 'vitest'
import type { DailyPoint, QueryPageRow } from '@/lib/growth/search-insights'
import { addDays, judgeOutcome, outcomeAction, pageAddresses, reworkQueries } from './outcome'

const LIVE = '2027-01-29'
function data(days: number, before: { pos: number; imp: number; clicks?: number } | null, after: { pos: number; imp: number; clicks?: number }, siteAfter = 100) {
  const rows: QueryPageRow[] = []
  const siteDaily: DailyPoint[] = []
  for (let i = -28; i <= days; i++) {
    const date = addDays(LIVE, i)
    siteDaily.push({ date, clicks: 1, impressions: i > 0 ? siteAfter : 100, position: 10 } as DailyPoint)
    const s = i < 0 ? before : i > 0 ? after : null
    if (s && s.imp > 0) rows.push({ date, query: 'q', page: 'p', clicks: s.clicks ?? 0, impressions: s.imp, position: s.pos } as QueryPageRow)
  }
  return { liveDate: LIVE, rows, siteDaily }
}
const judge = (...a: Parameters<typeof data>) => judgeOutcome(data(...a))

describe('did a change help', () => {
  it('waits for 14 days and is final at 28', () => {
    expect(judge(10, { pos: 10, imp: 5 }, { pos: 5, imp: 5 }).outcome).toBe('too_early')
    expect(judge(14, { pos: 10, imp: 5 }, { pos: 5, imp: 5 })).toMatchObject({ outcome: 'improved', final: false })
    expect(judge(28, { pos: 10, imp: 5 }, { pos: 5, imp: 5 })).toMatchObject({ outcome: 'improved', final: true })
  })
  it('tells no change, worse and too little data apart', () => {
    expect(judge(28, { pos: 10, imp: 5 }, { pos: 10, imp: 5 }).outcome).toBe('no_change')
    expect(judge(28, { pos: 5, imp: 10 }, { pos: 12, imp: 4 }).outcome).toBe('worse')
    expect(judge(28, { pos: 5, imp: 1 }, { pos: 12, imp: 0 }).outcome).toBe('no_data')
  })
  it('does not blame a page for a quiet month across the whole site', () => {
    expect(judge(28, { pos: 5, imp: 10 }, { pos: 5, imp: 4 }, 40).outcome).toBe('no_change')
  })
  it('counts a new page being shown at all as a win', () => {
    expect(judge(28, null, { pos: 40, imp: 1 }).outcome).toBe('improved')
    expect(judge(28, null, { pos: 0, imp: 0 }).outcome).toBe('no_change')
  })
})

describe('what happens next', () => {
  const base = { final: true, autoMerged: true, isFollowUp: false, laterChangeOnPage: false }
  it('reworks once, undoes harm, and leaves the rest', () => {
    expect(outcomeAction({ ...base, outcome: 'no_change' })).toBe('rework')
    expect(outcomeAction({ ...base, outcome: 'no_change', isFollowUp: true })).toBe('none')
    expect(outcomeAction({ ...base, outcome: 'worse' })).toBe('undo')
    expect(outcomeAction({ ...base, outcome: 'worse', laterChangeOnPage: true })).toBe('rework')
    expect(outcomeAction({ ...base, outcome: 'improved' })).toBe('none')
    expect(outcomeAction({ ...base, outcome: 'worse', final: false })).toBe('none')
    expect(outcomeAction({ ...base, outcome: 'worse', autoMerged: false })).toBe('none')
  })
  it('lists the searches to aim at and every address of a page', () => {
    const rows = [
      { date: LIVE, query: 'a', page: 'p', clicks: 0, impressions: 9, position: 12 },
      { date: LIVE, query: 'top', page: 'p', clicks: 0, impressions: 90, position: 1 },
    ] as QueryPageRow[]
    expect(reworkQueries(rows, LIVE)).toEqual(['"a" (shown 9, position 12)'])
    expect(pageAddresses('www.x.uk', '/a/')).toContain('https://x.uk/a')
    expect(pageAddresses('x.uk', '/')).toContain('https://www.x.uk/')
  })
})
