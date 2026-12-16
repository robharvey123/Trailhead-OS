/**
 * Google Analytics 4 views for the Growth pages. Pure functions over the rows
 * the nightly ga4-sync stores (seo_ga4_summary, seo_ga4_breakdown,
 * seo_ga4_daily), so the pages and the daily report read the same numbers.
 */

export type Ga4Period = 'current' | 'prior'
export type Ga4Kind = 'channel' | 'source' | 'landing_page' | 'event'

export interface Ga4SummaryRow {
  period: Ga4Period
  date_from: string
  date_to: string
  users: number
  new_users: number
  sessions: number
  engaged_sessions: number
  engagement_rate: number | null
  avg_session_seconds: number | null
  key_events: number
}

export interface Ga4BreakdownRow {
  period: Ga4Period
  kind: Ga4Kind
  key: string
  users: number
  new_users: number
  sessions: number
  engaged_sessions: number
  key_events: number
  event_count: number
}

export interface Ga4DailyRow {
  date: string
  users: number
  new_users: number
  sessions: number
  engaged_sessions: number
  key_events: number
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}
const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : n(v))

/** Supabase returns numeric columns as strings; make every row numbers. */
export function normaliseSummary(rows: Array<Record<string, unknown>>): Ga4SummaryRow[] {
  return rows.map((r) => ({
    period: r.period === 'prior' ? 'prior' : 'current',
    date_from: String(r.date_from),
    date_to: String(r.date_to),
    users: n(r.users),
    new_users: n(r.new_users),
    sessions: n(r.sessions),
    engaged_sessions: n(r.engaged_sessions),
    engagement_rate: nOrNull(r.engagement_rate),
    avg_session_seconds: nOrNull(r.avg_session_seconds),
    key_events: n(r.key_events),
  }))
}

export function normaliseBreakdown(rows: Array<Record<string, unknown>>): Ga4BreakdownRow[] {
  return rows.map((r) => ({
    period: r.period === 'prior' ? 'prior' : 'current',
    kind: r.kind as Ga4Kind,
    key: String(r.key),
    users: n(r.users),
    new_users: n(r.new_users),
    sessions: n(r.sessions),
    engaged_sessions: n(r.engaged_sessions),
    key_events: n(r.key_events),
    event_count: n(r.event_count),
  }))
}

export function normaliseDaily(rows: Array<Record<string, unknown>>): Ga4DailyRow[] {
  return rows.map((r) => ({
    date: String(r.date),
    users: n(r.users),
    new_users: n(r.new_users),
    sessions: n(r.sessions),
    engaged_sessions: n(r.engaged_sessions),
    key_events: n(r.key_events),
  }))
}

export interface Ga4Totals {
  users: number
  newUsers: number
  sessions: number
  engagementRate: number | null // 0..1
  keyEvents: number
  keyEventRate: number | null // key events per session, 0..1
  avgSessionSeconds: number | null
  from: string | null
  to: string | null
}

const EMPTY: Ga4Totals = {
  users: 0,
  newUsers: 0,
  sessions: 0,
  engagementRate: null,
  keyEvents: 0,
  keyEventRate: null,
  avgSessionSeconds: null,
  from: null,
  to: null,
}

export function totalsFor(summary: Ga4SummaryRow[], period: Ga4Period): Ga4Totals {
  const r = summary.find((s) => s.period === period)
  if (!r) return EMPTY
  return {
    users: r.users,
    newUsers: r.new_users,
    sessions: r.sessions,
    engagementRate: r.engagement_rate ?? (r.sessions > 0 ? r.engaged_sessions / r.sessions : null),
    keyEvents: r.key_events,
    keyEventRate: r.sessions > 0 ? r.key_events / r.sessions : null,
    avgSessionSeconds: r.avg_session_seconds,
    from: r.date_from,
    to: r.date_to,
  }
}

export interface Ga4Line {
  key: string
  sessions: number
  priorSessions: number
  users: number
  newUsers: number
  engagementRate: number | null
  keyEvents: number
  priorKeyEvents: number
}

/** One kind's rows for the current window, with the prior window's numbers alongside, biggest first. */
export function linesFor(rows: Ga4BreakdownRow[], kind: Exclude<Ga4Kind, 'event'>, limit = 10): Ga4Line[] {
  const prior = new Map(rows.filter((r) => r.kind === kind && r.period === 'prior').map((r) => [r.key, r]))
  const current = rows.filter((r) => r.kind === kind && r.period === 'current')
  const lines: Ga4Line[] = current.map((r) => ({
    key: r.key,
    sessions: r.sessions,
    priorSessions: prior.get(r.key)?.sessions ?? 0,
    users: r.users,
    newUsers: r.new_users,
    engagementRate: r.sessions > 0 ? r.engaged_sessions / r.sessions : null,
    keyEvents: r.key_events,
    priorKeyEvents: prior.get(r.key)?.key_events ?? 0,
  }))
  // Something that had traffic last period and none now is a loss worth seeing.
  const seen = new Set(lines.map((l) => l.key))
  for (const [key, p] of prior) {
    if (!seen.has(key) && p.sessions > 0) {
      lines.push({ key, sessions: 0, priorSessions: p.sessions, users: 0, newUsers: 0, engagementRate: null, keyEvents: 0, priorKeyEvents: p.key_events })
    }
  }
  return lines.sort((a, b) => b.sessions - a.sessions || b.priorSessions - a.priorSessions).slice(0, limit)
}

export interface Ga4EventLine {
  name: string
  count: number
  priorCount: number
  users: number
  /** GA4 counts it as a key event (a conversion). */
  isKey: boolean
}

/** Custom and key events (GA4's automatic ones are dropped at sync). Key events first. */
export function eventLines(rows: Ga4BreakdownRow[], limit = 12): Ga4EventLine[] {
  const prior = new Map(rows.filter((r) => r.kind === 'event' && r.period === 'prior').map((r) => [r.key, r]))
  const current = rows.filter((r) => r.kind === 'event' && r.period === 'current')
  const names = new Set([...current.map((r) => r.key), ...prior.keys()])
  const lines: Ga4EventLine[] = [...names].map((name) => {
    const c = current.find((r) => r.key === name)
    const p = prior.get(name)
    return {
      name,
      count: c?.event_count ?? 0,
      priorCount: p?.event_count ?? 0,
      users: c?.users ?? 0,
      isKey: (c?.key_events ?? 0) > 0 || (p?.key_events ?? 0) > 0,
    }
  })
  return lines
    .sort((a, b) => Number(b.isKey) - Number(a.isKey) || b.count - a.count || b.priorCount - a.priorCount)
    .slice(0, limit)
}

/** Percent change, rounded; null when there is no base to compare with. */
export function pct(current: number, prior: number): number | null {
  if (prior <= 0) return null
  return Math.round(((current - prior) / prior) * 100)
}

/** Which product's enquiries in Leads belong to a site, by domain. */
export function productSlugForDomain(domain: string): 'engineer-os' | 'mvp-cricket' | 'mvp-golf' | null {
  const host = domain.toLowerCase().replace(/^www\./, '')
  if (host === 'engineeros.uk') return 'engineer-os'
  if (host === 'mvpcricket.app') return 'mvp-cricket'
  if (host === 'mvpgolf.app') return 'mvp-golf'
  return null
}

/** Landing page paths come back as "/path"; "(not set)" is GA4's own label for sessions with no page. */
export function landingLabel(key: string): string {
  if (key === '(not set)' || key === '') return '(no landing page recorded)'
  return key
}
