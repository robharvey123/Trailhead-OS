import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

import { nextFixPerSite, type SeoFix } from './seo-fixes'

function fix(p: Partial<SeoFix>): SeoFix {
  return {
    id: 'x', site_id: 's1', report_date: '2026-12-15', rank: 1, title: 't', detail: 'd', evidence: null, target: null,
    status: 'open', note: null, pr_url: null, pr_number: null, requested_at: null, run_url: null,
    created_at: '', updated_at: '', site: { name: 'S', domain: 's.uk', repo: 'o/r' }, ...p,
  }
}

describe('nextFixPerSite', () => {
  it('takes the oldest, highest-ranked open fix per site', () => {
    const picks = nextFixPerSite([
      fix({ id: 'a2', rank: 2 }),
      fix({ id: 'a1', rank: 1 }),
      fix({ id: 'old', rank: 3, report_date: '2026-12-14' }),
      fix({ id: 'b1', site_id: 's2' }),
    ])
    expect(picks.map((f) => f.id).sort()).toEqual(['b1', 'old'])
  })

  it('skips sites with a fix building or a PR open, and sites with no repo', () => {
    const picks = nextFixPerSite([
      fix({ id: 'a1' }),
      fix({ id: 'a-pr', status: 'pr_open' }),
      fix({ id: 'b1', site_id: 's2', site: { name: 'B', domain: 'b.uk', repo: null } }),
      fix({ id: 'c1', site_id: 's3' }),
    ])
    expect(picks.map((f) => f.id)).toEqual(['c1'])
  })
})
