import { describe, expect, it } from 'vitest'
import { buildClientReport, clientReportFilename } from './client-report-data'
import type { DailyPoint, QueryPageRow } from './search-insights'

function day(offset: number): string {
  const d = new Date(Date.UTC(2026, 11, 14))
  d.setUTCDate(d.getUTCDate() - offset)
  return d.toISOString().slice(0, 10)
}

const daily: DailyPoint[] = []
for (let i = 0; i < 56; i++) {
  const current = i < 28
  daily.push({ date: day(i), clicks: current ? 3 : 2, impressions: current ? 100 : 80, position: current ? 8 : 10 })
}

const rows: QueryPageRow[] = [
  { date: day(1), query: 'roller shutters essex', page: 'https://www.example.co.uk/shutters', clicks: 4, impressions: 300, position: 7 },
  { date: day(30), query: 'roller shutters essex', page: 'https://www.example.co.uk/shutters', clicks: 1, impressions: 200, position: 12 },
  { date: day(2), query: 'brand name', page: 'https://www.example.co.uk/', clicks: 20, impressions: 40, position: 1 },
]

describe('buildClientReport', () => {
  const report = buildClientReport({
    site: { name: 'Example Ltd', domain: 'example.co.uk' },
    daily,
    rows,
    fixes: [
      { title: 'Fix the shutters title', status: 'merged', updated_at: '2026-12-01T10:00:00Z' },
      { title: 'Old fix', status: 'merged', updated_at: '2026-01-01T10:00:00Z' },
      { title: 'Add FAQ to the shutters page', status: 'open', updated_at: '2026-12-14T10:00:00Z' },
      { title: 'Rejected idea', status: 'closed', updated_at: '2026-12-14T10:00:00Z' },
    ],
  })

  it('compares the last 28 days with the 28 before', () => {
    expect(report.headline[0]).toMatchObject({ value: '84', prior: '56', good: true })
    expect(report.headline[0].change).toBe('Up 50% on the previous 28 days')
    expect(report.headline[3]).toMatchObject({ value: '8', prior: '10', good: true })
  })

  it('lists quick wins and climbing searches', () => {
    expect(report.quickWins.map((q) => q.search)).toEqual(['roller shutters essex'])
    expect(report.climbing[0]).toMatchObject({ search: 'roller shutters essex', from: 12, to: 7 })
  })

  it('shows only recent done work and live next steps, by title', () => {
    expect(report.done).toEqual(['Fix the shutters title'])
    expect(report.next).toEqual(['Add FAQ to the shutters page'])
  })

  it('shortens page URLs', () => {
    expect(report.topPages.map((p) => p.page)).toContain('/shutters')
  })

  it('handles a site with no data', () => {
    const empty = buildClientReport({ site: { name: 'New', domain: 'new.test' }, daily: [], rows: [], fixes: [] })
    expect(empty.hasData).toBe(false)
    expect(empty.summary[0]).toMatch(/not shown the site/)
  })
})

describe('clientReportFilename', () => {
  it('slugs the site name', () => {
    expect(clientReportFilename('Add Shutters & Co', '2026-12-15')).toBe('add-shutters-co-search-report-2026-12-15.pdf')
  })
})
