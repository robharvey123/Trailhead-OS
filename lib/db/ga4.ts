import { createClient } from '@/lib/supabase/server'
import {
  normaliseBreakdown,
  normaliseDaily,
  normaliseSummary,
  productSlugForDomain,
  type Ga4BreakdownRow,
  type Ga4DailyRow,
  type Ga4SummaryRow,
} from '@/lib/growth/ga4-insights'
import type { SeoSite } from '@/lib/types'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export type Ga4Site = Pick<
  SeoSite,
  'id' | 'name' | 'domain' | 'is_client' | 'ga4_property_id' | 'last_ga4_sync_at' | 'last_ga4_error' | 'last_ga4_error_at'
>

export interface SiteGa4Data {
  summary: Ga4SummaryRow[]
  breakdown: Ga4BreakdownRow[]
  daily: Ga4DailyRow[]
}

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/** Everything the GA4 panels need for one site. Empty when the tables don't exist yet (SQL not run). */
export async function getSiteGa4(supabase: SupabaseClient, siteId: string, days = 90): Promise<SiteGa4Data> {
  const [summary, breakdown, daily] = await Promise.all([
    supabase.from('seo_ga4_summary').select('*').eq('site_id', siteId),
    supabase.from('seo_ga4_breakdown').select('*').eq('site_id', siteId).limit(2000),
    supabase.from('seo_ga4_daily').select('*').eq('site_id', siteId).gte('date', isoDaysAgo(days)).order('date'),
  ])
  return {
    summary: normaliseSummary(summary.data ?? []),
    breakdown: normaliseBreakdown(breakdown.data ?? []),
    daily: normaliseDaily(daily.data ?? []),
  }
}

/** Every Growth site with its GA4 window totals and the last 28 days of daily sessions. */
export async function getGa4Portfolio(
  supabase: SupabaseClient
): Promise<{ sites: Ga4Site[]; summary: Map<string, Ga4SummaryRow[]>; daily: Map<string, Ga4DailyRow[]>; breakdown: Map<string, Ga4BreakdownRow[]> }> {
  const { data: siteRows, error } = await supabase
    .from('seo_sites')
    .select('id, name, domain, is_client, ga4_property_id, last_ga4_sync_at, last_ga4_error, last_ga4_error_at')
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  const sites = (siteRows ?? []) as Ga4Site[]
  const [summary, daily, breakdown] = await Promise.all([
    supabase.from('seo_ga4_summary').select('*'),
    supabase.from('seo_ga4_daily').select('*').gte('date', isoDaysAgo(29)).order('date'),
    supabase.from('seo_ga4_breakdown').select('*').in('kind', ['channel', 'event']).limit(5000),
  ])
  const group = <T,>(rows: Array<Record<string, unknown>>, norm: (r: Array<Record<string, unknown>>) => T[]) => {
    const m = new Map<string, T[]>(sites.map((s) => [s.id, []]))
    for (const r of rows) m.get(r.site_id as string)?.push(...norm([r]))
    return m
  }
  return {
    sites,
    summary: group(summary.data ?? [], normaliseSummary),
    daily: group(daily.data ?? [], normaliseDaily),
    breakdown: group(breakdown.data ?? [], normaliseBreakdown),
  }
}

export interface LeadsCount {
  current: number
  prior: number
  /** What is counted, for the label. */
  label: string
  href: string
  /** Earliest enquiry we hold, so a "0 last period" before intake existed isn't read as a drop. */
  since: string | null
}

/**
 * Enquiries that reached the OS from a site's forms over the same windows as
 * GA4, so GA4's key events can be checked against what actually arrived.
 * Product sites post to product_enquiries (PR 157); trailheadholdings.uk's
 * contact and discovery forms write to enquiries.
 */
export async function getLeadsForSite(
  supabase: SupabaseClient,
  domain: string,
  current: { from: string; to: string },
  prior: { from: string; to: string }
): Promise<LeadsCount | null> {
  const slug = productSlugForDomain(domain)
  const host = domain.toLowerCase().replace(/^www\./, '')
  const table = slug ? 'product_enquiries' : host === 'trailheadholdings.uk' ? 'enquiries' : null
  if (!table) return null
  const dateCol = slug ? 'occurred_at' : 'created_at'
  const count = async (w: { from: string; to: string }) => {
    let q = supabase
      .from(table)
      .select('id', { count: 'exact', head: true })
      .gte(dateCol, `${w.from}T00:00:00Z`)
      .lte(dateCol, `${w.to}T23:59:59Z`)
    if (slug) q = q.eq('product_slug', slug)
    const { count: c } = await q
    return c ?? 0
  }
  let first = supabase.from(table).select(dateCol).order(dateCol, { ascending: true }).limit(1)
  if (slug) first = first.eq('product_slug', slug)
  const [cur, pri, firstRow] = await Promise.all([count(current), count(prior), first])
  const since = ((firstRow.data?.[0] as Record<string, string> | undefined)?.[dateCol] ?? null)?.slice(0, 10) ?? null
  return {
    current: cur,
    prior: pri,
    label: slug ? 'Enquiries in Leads' : 'Website enquiries',
    href: slug ? '/crm/leads' : '/enquiries',
    since,
  }
}
