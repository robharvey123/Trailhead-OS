import { describe, expect, it } from 'vitest'
import { parsePlan, planQueueRows } from './weekly-plan'

const raw = {
  id: 'p1',
  week_start: '2027-01-04',
  status: 'proposed',
  headline: 'Push the new pages',
  review: [{ site_id: 'a', worked: ['One'], did_not: 'Two', numbers: 'x' }, 'junk'],
  strategy: [{ site_id: 'a', focus: 'F', why: 'W', change: 'C' }],
  items: [
    { key: 'k1', site_id: 'a', title: 'First', detail: 'Do it', evidence: 'e', target: '/x' },
    { key: 'k1', site_id: 'a', title: 'Repeat key', detail: 'Do it' },
    { key: 'k2', site_id: 'a', title: 'Second', detail: 'Do it', why: 'because', not_before: '2027-02-01' },
    { key: 'k3', site_id: 'b', title: 'No repo', detail: 'Do it', not_before: 'soon' },
    { key: 'k4', site_id: 'a', title: 'No detail' },
  ],
}

describe('weekly plan', () => {
  it('drops malformed and repeated parts', () => {
    const p = parsePlan(raw)
    expect(p.review).toEqual([{ site_id: 'a', worked: ['One'], did_not: ['Two'], numbers: 'x' }])
    expect(p.items.map((i) => i.key)).toEqual(['k1', 'k2', 'k3'])
    expect(p.items[2].not_before).toBeNull()
    expect(parsePlan({}).items).toEqual([])
  })

  it('queues only ticked items on known sites, after the ranks already used', () => {
    const rows = planQueueRows(parsePlan(raw), ['k2', 'k3', 'nope'], [{ id: 'a', repo: 'o/a' }, { id: 'b', repo: null }], '2027-01-04', [{ site_id: 'a', rank: 3 }, { site_id: 'a', rank: 1 }])
    expect(rows.map((r) => [r.title, r.rank, r.status, r.not_before, r.evidence])).toEqual([
      ['Second', 4, 'open', '2027-02-01', 'because'],
      ['No repo', 1, 'needs_rob', null, ''],
    ])
    expect(planQueueRows(parsePlan(raw), ['k1'], [], '2027-01-04', [])).toEqual([])
  })
})
