import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

import { MAX_FIXES_PER_RUN, nextFixPerSite, pickSelectedFixes, type SeoFix } from './seo-fixes'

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

describe('pickSelectedFixes', () => {
  it('builds several fixes for one site, even with a PR already open there', () => {
    const { build, skipped } = pickSelectedFixes(
      [
        fix({ id: 'pr', status: 'pr_open' }),
        fix({ id: 'a2', rank: 2 }),
        fix({ id: 'a1', rank: 1 }),
        fix({ id: 'a3', rank: 3 }),
        fix({ id: 'not-picked', rank: 4 }),
      ],
      ['a3', 'a1', 'a2']
    )
    expect(build.map((f) => f.id)).toEqual(['a1', 'a2', 'a3'])
    expect(skipped).toEqual([])
  })

  it('skips fixes that are not open, have no repo, or are unknown', () => {
    const { build, skipped } = pickSelectedFixes(
      [
        fix({ id: 'ok' }),
        fix({ id: 'done', status: 'merged', title: 'Done one' }),
        fix({ id: 'norepo', title: 'No repo', site: { name: 'B', domain: 'b.uk', repo: null } }),
      ],
      ['ok', 'done', 'norepo', 'ghost']
    )
    expect(build.map((f) => f.id)).toEqual(['ok'])
    expect(skipped.map((s) => [s.id, s.reason])).toEqual([
      ['done', 'not queued any more'],
      ['norepo', 'B has no repo set'],
      ['ghost', 'not found'],
    ])
  })

  it('caps one run at the per run limit', () => {
    const many = Array.from({ length: MAX_FIXES_PER_RUN + 2 }, (_, i) => fix({ id: `f${i}`, rank: i + 1 }))
    const { build, skipped } = pickSelectedFixes(many, many.map((f) => f.id))
    expect(build).toHaveLength(MAX_FIXES_PER_RUN)
    expect(skipped).toHaveLength(2)
  })
})
