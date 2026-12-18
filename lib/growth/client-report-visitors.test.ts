import { describe, expect, it } from 'vitest'
import { buildVisitorReport, durationWords, eventWords, pageWords } from './client-report-visitors'
import type { Ga4BreakdownRow, Ga4SummaryRow } from './ga4-insights'

const summary = (period: 'current' | 'prior', sessions: number, users: number, keyEvents: number): Ga4SummaryRow => ({
  period,
  date_from: period === 'current' ? '2026-11-20' : '2026-10-23',
  date_to: period === 'current' ? '2026-12-17' : '2026-11-19',
  users,
  new_users: Math.round(users * 0.8),
  sessions,
  engaged_sessions: Math.round(sessions * 0.7),
  engagement_rate: 0.7,
  avg_session_seconds: 245,
  key_events: keyEvents,
})

const row = (kind: Ga4BreakdownRow['kind'], key: string, sessions: number, extra: Partial<Ga4BreakdownRow> = {}): Ga4BreakdownRow => ({
  period: 'current',
  kind,
  key,
  users: sessions,
  new_users: sessions,
  sessions,
  engaged_sessions: sessions,
  key_events: 0,
  event_count: 0,
  ...extra,
})

describe('buildVisitorReport', () => {
  it('is null when the site has no Google Analytics visits', () => {
    expect(buildVisitorReport({ summary: [], breakdown: [], daily: [] })).toBeNull()
    expect(buildVisitorReport({ summary: [summary('current', 0, 0, 0), summary('prior', 0, 0, 0)], breakdown: [], daily: [] })).toBeNull()
  })

  const report = buildVisitorReport({
    summary: [summary('current', 30, 10, 2), summary('prior', 20, 8, 1)],
    breakdown: [
      row('channel', 'Direct', 20),
      row('channel', 'Organic Search', 10),
      row('event', 'click_to_call', 0, { event_count: 3, key_events: 2 }),
      row('event', 'gallery_open', 0, { event_count: 5 }),
      row('landing_page', '/', 12),
      row('landing_page', '/admin/login', 3),
      row('landing_page', '(not set)', 4),
      row('landing_page', '/areas/basildon', 2),
    ],
    daily: [
      { date: '2026-11-19', users: 1, new_users: 1, sessions: 9, engaged_sessions: 1, key_events: 0 },
      { date: '2026-12-01', users: 1, new_users: 1, sessions: 4, engaged_sessions: 1, key_events: 0 },
    ],
  })!

  it('puts plain words on channels, events and pages', () => {
    expect(report.sources.map((s) => [s.label, s.share])).toEqual([
      ['Came straight to the site', 67],
      ['Found you on Google', 33],
    ])
    expect(report.actions[0]).toMatchObject({ label: 'Tapped to call you', isKey: true, value: 3 })
    expect(report.landingPages.map((p) => p.label)).toEqual(['Home page', 'Areas: Basildon'])
  })

  it('compares with the previous 28 days and keeps only days in the window', () => {
    expect(report.hasComparison).toBe(true)
    expect(report.tiles[1]).toMatchObject({ value: '30', note: 'Up 50% on the previous 28 days', good: true })
    // Calls counted from the events (3), not GA4's once-per-visit key event total (2).
    expect(report.tiles[3]).toMatchObject({ value: '3', note: 'New this period', good: true })
    expect(report.daily).toHaveLength(28)
    expect(report.daily[0]).toEqual({ date: '2026-11-20', visits: 0 })
    expect(report.daily.find((d) => d.date === '2026-12-01')).toEqual({ date: '2026-12-01', visits: 4 })
    expect(report.summary[0]).toBe('10 people visited the site 30 times in the last 28 days, and 80% of them were new to the site.')
  })

  it('says tracking is new rather than showing a jump from zero', () => {
    const fresh = buildVisitorReport({ summary: [summary('current', 30, 10, 0), summary('prior', 0, 0, 0)], breakdown: [], daily: [] })!
    expect(fresh.hasComparison).toBe(false)
    expect(fresh.tiles[0].note).toBe('Tracking started recently, so no comparison yet')
    expect(fresh.summary.at(-1)).toMatch(/first chance to compare/)
    const late = buildVisitorReport({
      summary: [summary('current', 3, 2, 0), summary('prior', 0, 0, 0)],
      breakdown: [],
      daily: [{ date: '2026-12-15', users: 2, new_users: 2, sessions: 3, engaged_sessions: 2, key_events: 0 }],
    })!
    expect(late.daily).toHaveLength(3)
    expect(late.periodLabel).toContain('tracking started 15 Dec 2026')
    expect(late.summary[0]).toMatch(/^2 people visited the site 3 times since tracking started/)
  })
})

describe('words', () => {
  it('reads durations, events and paths', () => {
    expect(durationWords(544)).toBe('9 minutes')
    expect(durationWords(25)).toBe('25 seconds')
    expect(eventWords('book_a_survey')).toBe('Book a survey')
    expect(pageWords('/plantation-shutters/styles-and-colours')).toBe('Plantation shutters: Styles and colours')
  })
})
