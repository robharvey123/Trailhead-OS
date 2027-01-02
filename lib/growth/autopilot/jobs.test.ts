import { describe, expect, it } from 'vitest'
import { waitsOnRob, type SeoFix } from '@/lib/db/seo-fixes'
import { failedStep, indexStep, jobRunning, newPageKey, notIndexed, pageShowsStep, parseJob, volumesNote, type IndexJob, type PageShowsJob } from './jobs'

const index = (over: Partial<IndexJob> = {}): IndexJob => ({ kind: 'index', paths: ['/a', '/b'], indexed: [], ...over })
const shows = (over: Partial<PageShowsJob> = {}): PageShowsJob => ({ kind: 'page_shows', pages: [{ path: '/a', expect: ['x'] }], misses: 0, ...over })

describe('reading a job', () => {
  it('fills in the state and refuses anything incomplete or off the site', () => {
    expect(parseJob({ kind: 'index', paths: ['/a', '/a'] })).toEqual({ kind: 'index', paths: ['/a'], indexed: [] })
    expect(parseJob({ kind: 'volumes', keywords: [' Golf App '] })).toEqual({ kind: 'volumes', keywords: ['golf app'] })
    for (const bad of [null, {}, { kind: 'index', paths: [] }, { kind: 'index', paths: ['https://evil.test'] }, { kind: 'index', paths: ['//evil.test'] }, { kind: 'volumes' }, { kind: 'page_shows', pages: [{ path: '/a', expect: [] }] }, { kind: 'page_shows', pages: [null] }]) {
      expect(parseJob(bad)).toBeNull()
    }
  })
  it('waits on Rob only when stuck, malformed or not a check at all', () => {
    const waits = (auto_job: unknown) => waitsOnRob({ status: 'needs_rob', hold_reason: null, site: null, auto_job } as unknown as SeoFix)
    expect(waits({ kind: 'index', paths: ['/a'] })).toBe(false)
    expect(waits({ kind: 'index', paths: ['/a'], stuck: true })).toBe(true)
    expect(waits({ kind: 'nonsense' })).toBe(true)
    expect(waits(null)).toBe(true)
    expect(jobRunning(undefined)).toBe(false)
  })
})

describe('waiting for Google', () => {
  it('remembers pages already found and closes once all are in', () => {
    const first = indexStep(index(), ['/a'], '2027-01-02')
    expect(first).toEqual({ done: false, hold: null, job: index({ indexed: ['/a'], since: '2027-01-02', checked: '2027-01-02' }) })
    if (first.done) throw new Error('not done')
    expect(indexStep(first.job as IndexJob, ['/b'], '2027-01-03')).toMatchObject({ done: true, note: "Checked with Google: /a and /b are in its index." })
  })
  it('goes to Rob on day 14, naming only what is missing', () => {
    const job = index({ indexed: ['/a'], since: '2027-01-01' })
    expect(indexStep(job, [], '2027-01-14')).toMatchObject({ hold: null })
    const last = indexStep(job, [], '2027-01-15')
    expect(last).toMatchObject({ done: false, hold: 'Google has not listed /b after two weeks.', job: { stuck: true } })
    expect(notIndexed(last.done ? null : last.job)).toEqual(['/b'])
  })
})

describe('checking a live page', () => {
  it('needs two misses, and an unreachable page is not a miss', () => {
    expect(pageShowsStep(shows(), [], [], '2027-01-02').done).toBe(true)
    const once = pageShowsStep(shows(), ['/a, no x'], [], '2027-01-02')
    expect(once).toMatchObject({ hold: null, job: { misses: 1 } })
    expect(pageShowsStep(shows({ misses: 1 }), ['/a, no x'], [], '2027-01-03')).toMatchObject({ hold: 'Not on the live site: /a, no x.', job: { stuck: true } })
    expect(pageShowsStep(shows({ misses: 1 }), [], ['/a, down'], '2027-01-03')).toMatchObject({ hold: null, job: { misses: 1 } })
  })
  it('a check that cannot run is retried for two weeks', () => {
    expect(failedStep(index(), 'refused', '2027-01-02')).toMatchObject({ hold: null, job: { since: '2027-01-02' } })
    expect(failedStep(index({ since: '2027-01-01' }), 'refused', '2027-01-15')).toMatchObject({ hold: 'It could not be checked for two weeks: refused', job: { stuck: true } })
  })
})

it('writes volumes biggest first, with the unmeasurable ones named', () => {
  expect(volumesNote(['a', 'b', 'c', 'd'], [{ keyword: 'A', search_volume: 20 }, { keyword: 'b', search_volume: 1300 }, { keyword: 'c', search_volume: null }])).toBe('UK searches a month: b 1,300, a 20. Too few to measure: c, d.')
})

it('sees the same search worded another way', () => {
  const key = newPageKey('New page for "cricket club management software"')
  expect(newPageKey('New page for "cricket club management system"')).toBe(key)
  expect(newPageKey('New page for "management apps for cricket clubs"')).toBe(key)
  expect(newPageKey('New page for "cricket club website"')).not.toBe(key)
  expect(newPageKey('Lift "job sheet app" onto page one')).toBeNull()
})
