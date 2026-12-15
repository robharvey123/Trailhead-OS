/**
 * Search Console insights (Growth module). Pure functions over the rows the
 * nightly GSC sync already stores (seo_gsc_daily and seo_gsc_query_page), so
 * the dashboards and the daily report read the same numbers.
 *
 * Windows are anchored on the latest date with data, not today: Search Console
 * runs about two days behind, and anchoring on today would compare a short
 * current window with a full prior one.
 */
import { estimatedMonthlyUpside } from '@/lib/growth/ctr'

export interface DailyPoint {
  date: string
  clicks: number
  impressions: number
  position: number | null
}

export interface QueryPageRow {
  date: string
  query: string
  page: string
  clicks: number
  impressions: number
  position: number | null
}

export interface DateWindow {
  from: string // inclusive, YYYY-MM-DD
  to: string // inclusive, YYYY-MM-DD
}

export interface Windows {
  current: DateWindow
  prior: DateWindow
  days: number
}

export interface Metrics {
  clicks: number
  impressions: number
  /** 0 to 1. Null when there were no impressions. */
  ctr: number | null
  /** Impression-weighted average position. Null when there were no impressions. */
  position: number | null
}

export interface KeyedMetrics extends Metrics {
  key: string
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0) || 0)
const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : num(v))

/** Postgres numeric columns arrive from PostgREST as strings; coerce once at the edge. */
export function normaliseDaily(rows: Array<Record<string, unknown>>): DailyPoint[] {
  return rows.map((r) => ({
    date: String(r.date),
    clicks: num(r.clicks),
    impressions: num(r.impressions),
    position: numOrNull(r.position),
  }))
}

export function normaliseQueryPage(rows: Array<Record<string, unknown>>): QueryPageRow[] {
  return rows.map((r) => ({
    date: String(r.date),
    query: String(r.query),
    page: String(r.page),
    clicks: num(r.clicks),
    impressions: num(r.impressions),
    position: numOrNull(r.position),
  }))
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

/** The latest date present in the daily rows, or null when there are none. */
export function latestDate(daily: DailyPoint[]): string | null {
  let max: string | null = null
  for (const d of daily) if (max === null || d.date > max) max = d.date
  return max
}

/** A current window of `days` ending on `anchor`, and the same length before it. */
export function buildWindows(anchor: string, days = 28): Windows {
  const currentFrom = addDays(anchor, -(days - 1))
  const priorTo = addDays(currentFrom, -1)
  return {
    current: { from: currentFrom, to: anchor },
    prior: { from: addDays(priorTo, -(days - 1)), to: priorTo },
    days,
  }
}

function inWindow(date: string, w: DateWindow): boolean {
  return date >= w.from && date <= w.to
}

function finish(clicks: number, impressions: number, positionWeighted: number): Metrics {
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: impressions > 0 ? round1(positionWeighted / impressions) : null,
  }
}

/** Site totals for a window from the daily table. */
export function windowTotals(daily: DailyPoint[], w: DateWindow): Metrics {
  let clicks = 0
  let impressions = 0
  let pw = 0
  for (const d of daily) {
    if (!inWindow(d.date, w)) continue
    clicks += d.clicks
    impressions += d.impressions
    pw += (d.position ?? 0) * d.impressions
  }
  return finish(clicks, impressions, pw)
}

/** Percentage change, or null when the base is zero. */
export function pctChange(current: number, prior: number): number | null {
  if (prior === 0) return null
  return Math.round(((current - prior) / prior) * 1000) / 10
}

/** Aggregate query+page rows to one row per query or per page within a window. */
export function aggregate(rows: QueryPageRow[], by: 'query' | 'page', w: DateWindow): Map<string, KeyedMetrics> {
  const acc = new Map<string, { clicks: number; impressions: number; pw: number }>()
  for (const r of rows) {
    if (!inWindow(r.date, w)) continue
    const key = by === 'query' ? r.query : r.page
    const t = acc.get(key) ?? { clicks: 0, impressions: 0, pw: 0 }
    t.clicks += r.clicks
    t.impressions += r.impressions
    t.pw += (r.position ?? 0) * r.impressions
    acc.set(key, t)
  }
  const out = new Map<string, KeyedMetrics>()
  for (const [key, t] of acc) out.set(key, { key, ...finish(t.clicks, t.impressions, t.pw) })
  return out
}

export interface Mover {
  key: string
  current: Metrics
  prior: Metrics
  /** Positive means it moved up the page (better). Null when either side has no position. */
  positionGain: number | null
  clicksDelta: number
  impressionsDelta: number
}

export interface MoverSets {
  up: Mover[]
  down: Mover[]
  new: Mover[]
  lost: Mover[]
}

const EMPTY: Metrics = { clicks: 0, impressions: 0, ctr: null, position: null }

/**
 * Biggest movers between two windows. Up and down rank by positions gained or
 * lost, among keys with at least `minImpressions` in both windows so a single
 * impression can't top the list. New and lost rank by impressions.
 */
export function movers(
  rows: QueryPageRow[],
  by: 'query' | 'page',
  windows: Windows,
  { limit = 5, minImpressions = 5 }: { limit?: number; minImpressions?: number } = {}
): MoverSets {
  const cur = aggregate(rows, by, windows.current)
  const pri = aggregate(rows, by, windows.prior)
  const keys = new Set([...cur.keys(), ...pri.keys()])
  const all: Mover[] = []
  for (const key of keys) {
    const c = cur.get(key) ?? { key, ...EMPTY }
    const p = pri.get(key) ?? { key, ...EMPTY }
    all.push({
      key,
      current: c,
      prior: p,
      positionGain: c.position !== null && p.position !== null ? round1(p.position - c.position) : null,
      clicksDelta: c.clicks - p.clicks,
      impressionsDelta: c.impressions - p.impressions,
    })
  }
  const both = all.filter(
    (m) => m.positionGain !== null && m.current.impressions >= minImpressions && m.prior.impressions >= minImpressions
  )
  const byGain = (a: Mover, b: Mover) => (b.positionGain ?? 0) - (a.positionGain ?? 0)
  return {
    up: both.filter((m) => (m.positionGain ?? 0) > 0).sort(byGain).slice(0, limit),
    down: both
      .filter((m) => (m.positionGain ?? 0) < 0)
      .sort((a, b) => byGain(b, a))
      .slice(0, limit),
    new: all
      .filter((m) => m.prior.impressions === 0 && m.current.impressions >= minImpressions)
      .sort((a, b) => b.current.impressions - a.current.impressions)
      .slice(0, limit),
    lost: all
      .filter((m) => m.current.impressions === 0 && m.prior.impressions >= minImpressions)
      .sort((a, b) => b.prior.impressions - a.prior.impressions)
      .slice(0, limit),
  }
}

export interface StrikingRow extends KeyedMetrics {
  /** Estimated extra clicks a month at position 3. A model, see lib/growth/ctr.ts. */
  upside: number
}

/** Queries ranking 4 to 20: close enough to page one that a fix moves clicks. */
export function strikingDistance(
  rows: QueryPageRow[],
  w: DateWindow,
  days: number,
  { limit = 15, minImpressions = 10 }: { limit?: number; minImpressions?: number } = {}
): StrikingRow[] {
  return [...aggregate(rows, 'query', w).values()]
    .filter((q) => q.position !== null && q.position >= 4 && q.position <= 20 && q.impressions >= minImpressions)
    .map((q) => ({ ...q, upside: estimatedMonthlyUpside(q.impressions, q.position, days) }))
    .sort((a, b) => b.upside - a.upside || b.impressions - a.impressions)
    .slice(0, limit)
}

export interface CannibalRow {
  query: string
  impressions: number
  pages: Array<{ page: string; impressions: number; clicks: number; position: number | null; share: number }>
}

/**
 * Queries where two or more pages each take a real share of impressions, the
 * usual sign that pages are competing for the same search.
 */
export function cannibalisation(
  rows: QueryPageRow[],
  w: DateWindow,
  { limit = 10, minImpressions = 20, minShare = 0.15 }: { limit?: number; minImpressions?: number; minShare?: number } = {}
): CannibalRow[] {
  const byQuery = new Map<string, Map<string, { clicks: number; impressions: number; pw: number }>>()
  for (const r of rows) {
    if (!inWindow(r.date, w)) continue
    const pages = byQuery.get(r.query) ?? new Map()
    const t = pages.get(r.page) ?? { clicks: 0, impressions: 0, pw: 0 }
    t.clicks += r.clicks
    t.impressions += r.impressions
    t.pw += (r.position ?? 0) * r.impressions
    pages.set(r.page, t)
    byQuery.set(r.query, pages)
  }
  const out: CannibalRow[] = []
  for (const [query, pages] of byQuery) {
    const total = [...pages.values()].reduce((s, p) => s + p.impressions, 0)
    if (total < minImpressions) continue
    const list = [...pages.entries()]
      .map(([page, t]) => ({
        page,
        impressions: t.impressions,
        clicks: t.clicks,
        position: t.impressions > 0 ? round1(t.pw / t.impressions) : null,
        share: total > 0 ? t.impressions / total : 0,
      }))
      .filter((p) => p.share >= minShare)
      .sort((a, b) => b.impressions - a.impressions)
    if (list.length >= 2) out.push({ query, impressions: total, pages: list })
  }
  return out.sort((a, b) => b.impressions - a.impressions).slice(0, limit)
}

export const POSITION_BANDS = ['1 to 3', '4 to 10', '11 to 20', '21 to 50', '51+'] as const
export type PositionBand = (typeof POSITION_BANDS)[number]

export function bandFor(position: number): PositionBand {
  if (position < 3.5) return '1 to 3'
  if (position < 10.5) return '4 to 10'
  if (position < 20.5) return '11 to 20'
  if (position < 50.5) return '21 to 50'
  return '51+'
}

/** How many queries sit in each position band, current against prior. */
export function positionBands(
  rows: QueryPageRow[],
  windows: Windows
): Array<{ band: PositionBand; current: number; prior: number }> {
  const count = (w: DateWindow) => {
    const c = new Map<PositionBand, number>(POSITION_BANDS.map((b) => [b, 0]))
    for (const q of aggregate(rows, 'query', w).values()) {
      if (q.position === null || q.impressions === 0) continue
      const b = bandFor(q.position)
      c.set(b, (c.get(b) ?? 0) + 1)
    }
    return c
  }
  const cur = count(windows.current)
  const pri = count(windows.prior)
  return POSITION_BANDS.map((band) => ({ band, current: cur.get(band) ?? 0, prior: pri.get(band) ?? 0 }))
}

export interface OverlayPoint {
  day: number // 1-based day of the window
  date: string
  clicks: number
  impressions: number
  position: number | null
  priorDate: string
  priorClicks: number
  priorImpressions: number
  priorPosition: number | null
}

/** Day-by-day current window with the prior window laid over it. Missing days are zero. */
export function overlaySeries(daily: DailyPoint[], windows: Windows): OverlayPoint[] {
  const byDate = new Map(daily.map((d) => [d.date, d]))
  const out: OverlayPoint[] = []
  for (let i = 0; i < windows.days; i++) {
    const date = addDays(windows.current.from, i)
    const priorDate = addDays(windows.prior.from, i)
    const c = byDate.get(date)
    const p = byDate.get(priorDate)
    out.push({
      day: i + 1,
      date,
      clicks: c?.clicks ?? 0,
      impressions: c?.impressions ?? 0,
      position: c && c.impressions > 0 ? c.position : null,
      priorDate,
      priorClicks: p?.clicks ?? 0,
      priorImpressions: p?.impressions ?? 0,
      priorPosition: p && p.impressions > 0 ? p.position : null,
    })
  }
  return out
}

export interface OpportunityPoint {
  query: string
  position: number
  ctrPct: number
  impressions: number
  clicks: number
}

/** Queries for the CTR against position map, biggest by impressions. */
export function opportunityPoints(rows: QueryPageRow[], w: DateWindow, limit = 150): OpportunityPoint[] {
  return [...aggregate(rows, 'query', w).values()]
    .filter((q) => q.position !== null && q.impressions > 0)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, limit)
    .map((q) => ({
      query: q.key,
      position: q.position as number,
      ctrPct: Math.round((q.ctr ?? 0) * 1000) / 10,
      impressions: q.impressions,
      clicks: q.clicks,
    }))
}

/** Top rows by clicks then impressions, with the prior window alongside. */
export function topWithPrior(
  rows: QueryPageRow[],
  by: 'query' | 'page',
  windows: Windows,
  limit = 15
): Mover[] {
  const cur = aggregate(rows, by, windows.current)
  const pri = aggregate(rows, by, windows.prior)
  return [...cur.values()]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, limit)
    .map((c) => {
      const p = pri.get(c.key) ?? { key: c.key, ...EMPTY }
      return {
        key: c.key,
        current: c,
        prior: p,
        positionGain: c.position !== null && p.position !== null ? round1(p.position - c.position) : null,
        clicksDelta: c.clicks - p.clicks,
        impressionsDelta: c.impressions - p.impressions,
      }
    })
}

/** Strip the scheme and host so page URLs fit in a table. */
export function shortPath(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '') || '/'
}

/** True when a page list shows the same path on two hosts (www and bare, or http and https). */
export function duplicateHosts(pages: string[]): string[] {
  const hostsByPath = new Map<string, Set<string>>()
  for (const url of pages) {
    const m = url.match(/^(https?:\/\/[^/]+)(.*)$/)
    if (!m) continue
    const path = m[2] || '/'
    const set = hostsByPath.get(path) ?? new Set<string>()
    set.add(m[1])
    hostsByPath.set(path, set)
  }
  return [...hostsByPath.entries()].filter(([, hosts]) => hosts.size > 1).map(([path]) => path)
}
