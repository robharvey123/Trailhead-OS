import { google, type analyticsdata_v1beta } from 'googleapis'
import { readServiceAccount } from '@/lib/google/drive'
import { createClient } from '@/lib/supabase/service'
import type { SeoSite } from '@/lib/types'

/**
 * Google Analytics 4 → Growth module sync.
 *
 * Signs in as the OS service account (GOOGLE_DRIVE_SERVICE_ACCOUNT, the same
 * key as Google Drive) with the read-only Analytics scope. Rob adds that
 * service account as a Viewer on each GA4 property, so no one's personal
 * Google sign-in is involved and nothing breaks when a token expires.
 *
 * Per site per night:
 *  1. Find the property: seo_sites.ga4_property_id, else the GA4 property whose
 *     web stream URL matches the site's domain (Admin API), saved for next time.
 *  2. Daily users, sessions, engaged sessions and key events for 90 days → seo_ga4_daily.
 *  3. Exact totals for the last 28 complete days and the 28 before → seo_ga4_summary
 *     (unique users can't be added up from daily rows).
 *  4. The same two windows by channel, source / medium, landing page and event
 *     → seo_ga4_breakdown, replaced each run.
 *
 * Windows end yesterday: today's GA4 data is partial.
 */

export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly'
const DAILY_DAYS = 90
export const WINDOW_DAYS = 28
const BREAKDOWN_LIMIT = 25

/** Events GA4 collects on its own. They say nothing about growth, so they are left out of the event list. */
export const AUTO_EVENTS = new Set([
  'page_view',
  'session_start',
  'first_visit',
  'user_engagement',
  'scroll',
  'click',
  'view_search_results',
  'video_start',
  'video_progress',
  'video_complete',
  'file_download',
  'form_start',
])

export class Ga4NotConfiguredError extends Error {
  constructor(message = 'Google Analytics is not set up: GOOGLE_DRIVE_SERVICE_ACCOUNT is missing') {
    super(message)
    this.name = 'Ga4NotConfiguredError'
  }
}

export function ga4ServiceAccountEmail(): string | null {
  return readServiceAccount()?.client_email ?? null
}

function auth() {
  const key = readServiceAccount()
  if (!key) throw new Ga4NotConfiguredError()
  return new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: [GA4_SCOPE] })
}

// ── Pure helpers (tested) ───────────────────────────────────────────────────

export interface Ga4Window {
  from: string
  to: string
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Current = the 28 complete days ending yesterday; prior = the 28 before that. */
export function ga4Windows(today: string, days = WINDOW_DAYS): { current: Ga4Window; prior: Ga4Window } {
  const to = addDays(today, -1)
  const from = addDays(to, -(days - 1))
  return { current: { from, to }, prior: { from: addDays(from, -days), to: addDays(from, -1) } }
}

/** "https://www.engineeros.uk/" and "engineeros.uk" both become "engineeros.uk". */
export function bareHost(value: string): string {
  const trimmed = value.trim().toLowerCase()
  let host = trimmed
  try {
    host = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname
  } catch {
    host = trimmed.split('/')[0]
  }
  return host.replace(/^www\./, '')
}

/** Accepts "properties/123", "123" or a GA4 URL containing "p123". Returns the bare number or null. */
export function parsePropertyId(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  if (!v) return null
  const m = v.match(/^(?:properties\/)?(\d{5,})$/) ?? v.match(/[/#]p(\d{5,})(?:[/?#]|$)/)
  return m ? m[1] : null
}

export interface StreamCandidate {
  property: string // "properties/123"
  uri: string
}

/** The property whose web stream points at the site's domain, ignoring www. */
export function matchPropertyByDomain(streams: StreamCandidate[], domain: string): string | null {
  const want = bareHost(domain)
  const hit = streams.find((s) => s.uri && bareHost(s.uri) === want)
  return hit ? hit.property.replace(/^properties\//, '') : null
}

const num = (v: string | null | undefined) => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

// ── API calls ───────────────────────────────────────────────────────────────

type Supabase = ReturnType<typeof createClient>

/** Every web stream the service account can see, across all GA4 accounts. */
export async function listVisibleStreams(): Promise<StreamCandidate[]> {
  const admin = google.analyticsadmin({ version: 'v1beta', auth: auth() })
  const out: StreamCandidate[] = []
  let pageToken: string | undefined
  const properties: string[] = []
  do {
    const { data } = await admin.accountSummaries.list({ pageSize: 200, pageToken })
    for (const acc of data.accountSummaries ?? []) {
      for (const p of acc.propertySummaries ?? []) if (p.property) properties.push(p.property)
    }
    pageToken = data.nextPageToken ?? undefined
  } while (pageToken)
  for (const property of properties) {
    const { data } = await admin.properties.dataStreams.list({ parent: property, pageSize: 50 })
    for (const s of data.dataStreams ?? []) {
      if (s.webStreamData?.defaultUri) out.push({ property, uri: s.webStreamData.defaultUri })
    }
  }
  return out
}

async function resolveProperty(
  supabase: Supabase,
  site: SeoSite,
  streams: () => Promise<StreamCandidate[]>
): Promise<string | null> {
  const saved = parsePropertyId(site.ga4_property_id)
  if (saved) return saved
  let list: StreamCandidate[]
  try {
    list = await streams()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Could not look up GA4 properties (${message}). Enable the Google Analytics Admin API, or type the property ID on the site's Growth settings.`
    )
  }
  const found = matchPropertyByDomain(list, site.domain)
  // Not linked yet is a normal state (a client site, or access not granted
  // yet), not a failure: the site page explains how to link it.
  if (!found) return null
  await supabase.from('seo_sites').update({ ga4_property_id: found }).eq('id', site.id)
  return found
}

type Report = analyticsdata_v1beta.Schema$RunReportResponse

function rows(report: Report): Array<{ dims: string[]; mets: number[] }> {
  return (report.rows ?? []).map((r) => ({
    dims: (r.dimensionValues ?? []).map((d) => d.value ?? ''),
    mets: (r.metricValues ?? []).map((m) => num(m.value)),
  }))
}

const SESSION_METRICS = ['totalUsers', 'newUsers', 'sessions', 'engagedSessions', 'keyEvents'].map((name) => ({ name }))

export interface Ga4SyncResult {
  site: string
  property: string
  days: number
  breakdownRows: number
}

/** Returns null when the site has no GA4 property linked (nothing to sync). */
export async function syncSiteGa4(site: SeoSite, streams?: () => Promise<StreamCandidate[]>): Promise<Ga4SyncResult | null> {
  const supabase = createClient()
  let cachedStreams: Promise<StreamCandidate[]> | null = null
  const getStreams = streams ?? (() => (cachedStreams ??= listVisibleStreams()))
  const propertyId = await resolveProperty(supabase, site, getStreams)
  if (!propertyId) {
    await supabase.from('seo_sites').update({ last_ga4_error: null, last_ga4_error_at: null }).eq('id', site.id)
    return null
  }
  const property = `properties/${propertyId}`
  const data = google.analyticsdata({ version: 'v1beta', auth: auth() })

  const today = new Date().toISOString().slice(0, 10)
  const w = ga4Windows(today)
  const ranges = [
    { name: 'current', startDate: w.current.from, endDate: w.current.to },
    { name: 'prior', startDate: w.prior.from, endDate: w.prior.to },
  ]

  const breakdownSpecs: Array<{ kind: 'channel' | 'source' | 'landing_page' | 'event'; dimension: string; metrics: Array<{ name: string }> }> = [
    { kind: 'channel', dimension: 'sessionDefaultChannelGroup', metrics: SESSION_METRICS },
    { kind: 'source', dimension: 'sessionSourceMedium', metrics: SESSION_METRICS },
    { kind: 'landing_page', dimension: 'landingPage', metrics: SESSION_METRICS },
    { kind: 'event', dimension: 'eventName', metrics: [{ name: 'totalUsers' }, { name: 'eventCount' }, { name: 'keyEvents' }] },
  ]

  let batch: analyticsdata_v1beta.Schema$BatchRunReportsResponse
  try {
    const res = await data.properties.batchRunReports({
      property,
      requestBody: {
        requests: [
          {
            dateRanges: [{ startDate: addDays(today, -DAILY_DAYS), endDate: 'yesterday' }],
            dimensions: [{ name: 'date' }],
            metrics: SESSION_METRICS,
            orderBys: [{ dimension: { dimensionName: 'date' } }],
            limit: String(DAILY_DAYS + 2),
          },
          {
            dateRanges: ranges,
            metrics: [...SESSION_METRICS, { name: 'engagementRate' }, { name: 'averageSessionDuration' }],
          },
          ...breakdownSpecs.slice(0, 3).map((b) => ({
            dateRanges: ranges,
            dimensions: [{ name: b.dimension }],
            metrics: b.metrics,
            orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
            limit: String(BREAKDOWN_LIMIT * 2),
          })),
        ],
      },
    })
    batch = res.data
  } catch (err) {
    throw new Error(friendlyApiError(err, propertyId))
  }
  // batchRunReports takes at most 5 requests; events go in their own call.
  let eventsReport: Report
  try {
    const res = await data.properties.runReport({
      property,
      requestBody: {
        dateRanges: ranges,
        dimensions: [{ name: 'eventName' }],
        metrics: breakdownSpecs[3].metrics,
        orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
        limit: '100',
      },
    })
    eventsReport = res.data
  } catch (err) {
    throw new Error(friendlyApiError(err, propertyId))
  }

  const [dailyReport, summaryReport, ...breakdownReports] = batch.reports ?? []

  // 1. Daily (date comes back as YYYYMMDD).
  const daily = rows(dailyReport ?? {}).map(({ dims, mets }) => ({
    site_id: site.id,
    date: `${dims[0].slice(0, 4)}-${dims[0].slice(4, 6)}-${dims[0].slice(6, 8)}`,
    users: mets[0],
    new_users: mets[1],
    sessions: mets[2],
    engaged_sessions: mets[3],
    key_events: mets[4],
  }))
  if (daily.length) {
    const { error } = await supabase.from('seo_ga4_daily').upsert(daily, { onConflict: 'site_id,date' })
    if (error) throw new Error(error.message)
  }

  // 2. Window totals. With several date ranges GA4 adds a dateRange dimension.
  const now = new Date().toISOString()
  const summaryRows = rows(summaryReport ?? {})
  const summary = (['current', 'prior'] as const).map((period) => {
    const r = summaryRows.find((x) => x.dims[0] === period)
    const win = w[period]
    return {
      site_id: site.id,
      period,
      date_from: win.from,
      date_to: win.to,
      users: r?.mets[0] ?? 0,
      new_users: r?.mets[1] ?? 0,
      sessions: r?.mets[2] ?? 0,
      engaged_sessions: r?.mets[3] ?? 0,
      key_events: r?.mets[4] ?? 0,
      engagement_rate: r ? Math.round(r.mets[5] * 10000) / 10000 : null,
      avg_session_seconds: r ? Math.round(r.mets[6]) : null,
      synced_at: now,
    }
  })
  {
    const { error } = await supabase.from('seo_ga4_summary').upsert(summary, { onConflict: 'site_id,period' })
    if (error) throw new Error(error.message)
  }

  // 3. Breakdowns: dims are [value, dateRange].
  const breakdown: Array<Record<string, unknown>> = []
  breakdownSpecs.slice(0, 3).forEach((spec, i) => {
    for (const { dims, mets } of rows(breakdownReports[i] ?? {})) {
      const key = (dims[0] || '(not set)').slice(0, 300)
      breakdown.push({
        site_id: site.id,
        period: dims[1] === 'prior' ? 'prior' : 'current',
        kind: spec.kind,
        key,
        users: mets[0],
        new_users: mets[1],
        sessions: mets[2],
        engaged_sessions: mets[3],
        key_events: mets[4],
        event_count: 0,
        synced_at: now,
      })
    }
  })
  for (const { dims, mets } of rows(eventsReport)) {
    if (AUTO_EVENTS.has(dims[0])) continue
    breakdown.push({
      site_id: site.id,
      period: dims[1] === 'prior' ? 'prior' : 'current',
      kind: 'event',
      key: dims[0].slice(0, 300),
      users: mets[0],
      new_users: 0,
      sessions: 0,
      engaged_sessions: 0,
      event_count: mets[1],
      key_events: mets[2],
      synced_at: now,
    })
  }
  // Same key can't appear twice per (period, kind), but collapse defensively.
  const unique = new Map<string, Record<string, unknown>>()
  for (const b of breakdown) unique.set(`${b.period}|${b.kind}|${b.key}`, b)
  {
    const { error: delError } = await supabase.from('seo_ga4_breakdown').delete().eq('site_id', site.id)
    if (delError) throw new Error(delError.message)
    const all = [...unique.values()]
    for (let i = 0; i < all.length; i += 500) {
      const { error } = await supabase.from('seo_ga4_breakdown').insert(all.slice(i, i + 500))
      if (error) throw new Error(error.message)
    }
  }

  await supabase
    .from('seo_sites')
    .update({ last_ga4_sync_at: now, last_ga4_error: null, last_ga4_error_at: null })
    .eq('id', site.id)

  return { site: site.domain, property: propertyId, days: daily.length, breakdownRows: unique.size }
}

function friendlyApiError(err: unknown, propertyId: string): string {
  const message = err instanceof Error ? err.message : String(err)
  const email = ga4ServiceAccountEmail() ?? 'the OS service account'
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(message)) {
    return `The Google Analytics Data API is not enabled on the service account's Google Cloud project. Enable it, then refresh. (${message.slice(0, 160)})`
  }
  if (/permission|PERMISSION_DENIED|403/i.test(message)) {
    return `${email} cannot read GA4 property ${propertyId}. Add it as a Viewer in GA4 Admin, Property access management.`
  }
  return message
}

export async function recordGa4Error(siteId: string, message: string): Promise<void> {
  const supabase = createClient()
  await supabase
    .from('seo_sites')
    .update({ last_ga4_error: message.slice(0, 500), last_ga4_error_at: new Date().toISOString() })
    .eq('id', siteId)
}

/** Cron entry point: every site that wants GA4; one site's failure never stops the rest. */
export async function syncAllGa4Sites(): Promise<{
  synced: Ga4SyncResult[]
  notLinked: string[]
  errors: Array<{ site: string; error: string }>
}> {
  if (!readServiceAccount()) throw new Ga4NotConfiguredError()
  const supabase = createClient()
  const { data: sites, error } = await supabase.from('seo_sites').select('*').order('created_at')
  if (error) throw new Error(error.message)
  let cachedStreams: Promise<StreamCandidate[]> | null = null
  const streams = () => (cachedStreams ??= listVisibleStreams())
  const synced: Ga4SyncResult[] = []
  const notLinked: string[] = []
  const errors: Array<{ site: string; error: string }> = []
  for (const site of (sites ?? []) as SeoSite[]) {
    try {
      const result = await syncSiteGa4(site, streams)
      if (result) synced.push(result)
      else notLinked.push(site.domain)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[ga4-sync] ${site.domain}: ${message}`)
      errors.push({ site: site.domain, error: message })
      await recordGa4Error(site.id, message)
    }
  }
  return { synced, notLinked, errors }
}
