import { describe, expect, it } from 'vitest'
import { currentGoalValues, goalProgress, normaliseGoals, type GoalRow } from './goals'

const goal: GoalRow = { metric: 'google_visits', baseline: 5, target: 120, start_date: '2026-12-18', target_date: '2027-06-18', note: null }

describe('goalProgress', () => {
  it('waits a month before judging pace', () => {
    const p = goalProgress(goal, 6, '2026-12-20')
    expect(p.status).toBe('not_started')
    expect(p.statusText).toContain('15 Jan 2027')
  })

  it('compares with a straight line from baseline to target', () => {
    // Half way through (about 18 Mar): expected ~62.
    expect(goalProgress(goal, 64, '2027-03-19').status).toBe('on_track')
    expect(goalProgress(goal, 80, '2027-03-19').status).toBe('ahead')
    expect(goalProgress(goal, 30, '2027-03-19')).toMatchObject({ status: 'behind', pctToTarget: 22 })
    expect(goalProgress(goal, 130, '2027-03-19')).toMatchObject({ status: 'ahead', statusText: 'Target reached', pctToTarget: 100 })
  })

  it('says when there is no data', () => {
    expect(goalProgress(goal, null, '2027-03-19').status).toBe('no_data')
  })
})

describe('currentGoalValues', () => {
  it('counts 28-day visits and page-one searches seen 10+ times', () => {
    const v = currentGoalValues({
      gscDaily: [
        { date: '2026-12-16', clicks: 3, impressions: 100, position: 20 },
        { date: '2026-11-01', clicks: 9, impressions: 100, position: 20 },
      ],
      rows: [
        { date: '2026-12-15', query: 'add shutters', page: '/', clicks: 3, impressions: 40, position: 5 },
        { date: '2026-12-15', query: 'shutters essex', page: '/', clicks: 0, impressions: 5, position: 8 },
        { date: '2026-12-15', query: 'shutters kent', page: '/', clicks: 0, impressions: 50, position: 30 },
      ],
      contacts: 7,
    })
    expect(v).toEqual({ google_visits: 3, page_one_searches: 1, contacts: 7 })
  })
})

describe('normaliseGoals', () => {
  it('keeps known measures in a fixed order and coerces numbers', () => {
    const g = normaliseGoals([
      { metric: 'contacts', baseline: '7', target: '15', start_date: '2026-12-18', target_date: '2027-06-18' },
      { metric: 'google_visits', baseline: '5', target: '120', start_date: '2026-12-18', target_date: '2027-06-18' },
      { metric: 'other', baseline: 1, target: 2 },
    ])
    expect(g.map((x) => [x.metric, x.target])).toEqual([
      ['google_visits', 120],
      ['contacts', 15],
    ])
  })
})
