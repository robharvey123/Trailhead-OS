import { createClient } from '@/lib/supabase/server'
import { normaliseDaily, normaliseQueryPage, type DailyPoint, type QueryPageRow } from '@/lib/growth/search-insights'
import type { SeoSite } from '@/lib/types'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

const PAGE = 1000

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

export type SearchSite = Pick<SeoSite, 'id' | 'name' | 'domain' | 'gsc_property' | 'is_client' | 'last_gsc_sync_at'>

/** Every site with a Search Console property and its daily totals for the last `days`. */
export async function getSearchPortfolio(
  supabase: SupabaseClient,
  days = 120
): Promise<{ sites: SearchSite[]; daily: Map<string, DailyPoint[]> }> {
  const { data: siteRows, error } = await supabase
    .from('seo_sites')
    .select('id, name, domain, gsc_property, is_client, last_gsc_sync_at')
    .not('gsc_property', 'is', null)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  const sites = (siteRows ?? []) as SearchSite[]

  const since = isoDaysAgo(days)
  const daily = new Map<string, DailyPoint[]>(sites.map((s) => [s.id, []]))
  for (let from = 0; ; from += PAGE) {
    const { data, error: dailyError } = await supabase
      .from('seo_gsc_daily')
      .select('site_id, date, clicks, impressions, position')
      .gte('date', since)
      .order('date', { ascending: true })
      .order('site_id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (dailyError) throw new Error(dailyError.message)
    for (const r of data ?? []) daily.get(r.site_id as string)?.push(...normaliseDaily([r]))
    if (!data || data.length < PAGE) break
  }
  return { sites, daily }
}

/** Query and page rows for one site since `days` ago, paged past the API row cap. */
export async function getQueryPageRows(
  supabase: SupabaseClient,
  siteId: string,
  days = 70
): Promise<QueryPageRow[]> {
  const since = isoDaysAgo(days)
  const rows: QueryPageRow[] = []
  for (let from = 0; from < 50 * PAGE; from += PAGE) {
    const { data, error } = await supabase
      .from('seo_gsc_query_page')
      .select('date, query, page, clicks, impressions, position')
      .eq('site_id', siteId)
      .gte('date', since)
      .order('date', { ascending: true })
      .order('query', { ascending: true })
      .order('page', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...normaliseQueryPage(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return rows
}
