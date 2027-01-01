import { describe, expect, it } from 'vitest'
import type { SeoFix } from '@/lib/db/seo-fixes'
import { buildable, londonNow, MAX_ATTEMPTS, weeklyEmail } from './schedule'

const now = new Date('2027-01-04T09:00:00Z')
const fix = (id: string, site: string, over: Record<string, unknown> = {}) =>
  ({ id, site_id: site, status: 'open', report_date: '2027-01-01', rank: 1, requested_at: null, updated_at: '2027-01-01T00:00:00Z', hold_reason: null, not_before: null, build_attempts: 0, title: id, note: null, site: { name: site, domain: 'x', repo: 'o/r', auto_seo: true }, ...over }) as unknown as SeoFix
const ids = (fixes: SeoFix[], recheck: SeoFix[] = [], max = 10) => buildable(fixes, recheck, now, max).picks.map((f) => f.id)

describe('london time', () => {
  it('knows the day, hour and Monday, summer time included', () => {
    expect(londonNow(now)).toEqual({ hour: 9, weekday: 1, today: '2027-01-04', monday: '2027-01-04' })
    expect(londonNow(new Date('2027-07-04T23:30:00Z'))).toMatchObject({ hour: 0, weekday: 1, monday: '2027-07-05' })
    expect(londonNow(new Date('2027-01-10T12:00:00Z')).monday).toBe('2027-01-04')
  })
})

describe('what gets built next', () => {
  it('takes turns between sites and puts refreshes first', () => {
    const list = [fix('a1', 'a'), fix('a2', 'a', { rank: 2 }), fix('a3', 'a', { rank: 3 }), fix('b1', 'b')]
    expect(ids(list)).toEqual(['a1', 'b1', 'a2', 'a3'])
    expect(ids(list, [], 2)).toEqual(['a1', 'b1'])
    const pr = fix('a9', 'a', { status: 'pr_open', rank: 9 })
    expect(ids([...list, pr], [pr])[0]).toBe('a9')
  })
  it('leaves planned dates, held work and sites with no repo', () => {
    expect(ids([fix('later', 'a', { not_before: '2027-03-01' }), fix('held', 'a', { hold_reason: 'x' }), fix('none', 'b', { site: { repo: null } }), fix('due', 'c', { not_before: '2027-01-04' })])).toEqual(['due'])
  })
  it('waits for a run in progress, picks up a dead one, and gives up in the end', () => {
    expect(ids([fix('a', 'a', { requested_at: '2027-01-04T08:00:00Z' }), fix('b', 'b')])).toEqual([])
    expect(ids([fix('a', 'a', { status: 'building', requested_at: '2027-01-04T01:00:00Z', updated_at: '2027-01-04T01:00:00Z' })])).toEqual(['a'])
    const r = buildable([fix('a', 'a', { build_attempts: MAX_ATTEMPTS })], [], now, 10)
    expect([r.picks.length, r.giveUp.length]).toEqual([0, 1])
  })
})

describe('the weekly email', () => {
  const sites = [{ id: 'a', name: 'Site A', auto_seo: true }, { id: 'b', name: 'Site B', auto_seo: false }]
  it('leads with the plan to sign off, then each site, then what needs Rob', () => {
    const m = weeklyEmail({
      sites,
      events: [{ kind: 'live', detail: 'x', site_id: 'a', created_at: '' }, { kind: 'undone', detail: 'Bad one: why', site_id: 'a', created_at: '' }],
      waiting: [fix('Needs a price', 'Site A', { status: 'needs_rob' })],
      plan: { headline: 'Push pages', status: 'proposed', items: 2 },
      url: 'https://os',
    })
    expect(m.subject).toBe('SEO week: 1 live, plan to sign off')
    expect(m.lines[0]).toContain('Push pages')
    expect(m.lines).toContain('Site A: 1 went live, 1 undone.')
    expect(m.lines).toContain('Site B: automatic SEO is off.')
    expect(m.lines.join('\n')).toContain('1 item needs you')
  })
  it('still goes out with no plan', () => {
    const m = weeklyEmail({ sites, events: [], waiting: [], plan: null, url: '' })
    expect(m.lines[0]).toMatch(/did not arrive/)
    expect(m.lines).toContain('Site A: no changes this week.')
  })
})
