import { createClient } from '@/lib/supabase/server'
import type { CompetitorKeywordRow } from '@/lib/growth/research'
import type { StoredKeyword, SuggestedCompetitor } from '@/lib/growth/research-run'
import type { TopPage } from '@/lib/growth/labs'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export interface KeywordLookup {
  id: string
  query: string
  results: StoredKeyword[]
  cost_usd: number
  created_at: string
}

export interface LookupSummary {
  id: string
  query: string
  cost_usd: number
  created_at: string
}

export interface TrackedCompetitor {
  domain: string
  added_by: string
  last_pulled_at: string | null
  keyword_count: number | null
}

export interface CompetitorSnapshot {
  domain: string
  is_own: boolean
  taken_at: string
  organic_keywords: number | null
  top3: number | null
  top10: number | null
  organic_etv: number | null
  referring_domains: number | null
  backlinks: number | null
  top_pages: TopPage[]
  error: string | null
  cost_usd: number
}

/** The keyword lookup to show (the one asked for, else the latest) and the recent list. */
export async function getKeywordLookups(
  supabase: SupabaseClient,
  siteId: string,
  lookupId?: string
): Promise<{ current: KeywordLookup | null; recent: LookupSummary[] }> {
  const { data: recent } = await supabase
    .from('seo_research_lookups')
    .select('id, query, cost_usd, created_at')
    .eq('site_id', siteId)
    .eq('kind', 'keywords')
    .order('created_at', { ascending: false })
    .limit(12)
  const list = (recent ?? []) as LookupSummary[]
  const id = lookupId && list.some((l) => l.id === lookupId) ? lookupId : list[0]?.id
  if (!id) return { current: null, recent: list }
  const { data } = await supabase
    .from('seo_research_lookups')
    .select('id, query, results, cost_usd, created_at')
    .eq('id', id)
    .maybeSingle()
  return { current: (data as KeywordLookup | null) ?? null, recent: list }
}

export async function getCompetitorSuggestions(
  supabase: SupabaseClient,
  siteId: string
): Promise<{ results: SuggestedCompetitor[]; created_at: string } | null> {
  const { data } = await supabase
    .from('seo_research_lookups')
    .select('results, created_at')
    .eq('site_id', siteId)
    .eq('kind', 'competitor_suggest')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as { results: SuggestedCompetitor[]; created_at: string } | null) ?? null
}

export async function getTrackedCompetitors(supabase: SupabaseClient, siteId: string): Promise<TrackedCompetitor[]> {
  const { data } = await supabase
    .from('seo_competitors')
    .select('domain, added_by, last_pulled_at, keyword_count')
    .eq('site_id', siteId)
    .eq('tracked', true)
    .order('created_at', { ascending: true })
  return (data ?? []) as TrackedCompetitor[]
}

/** The newest snapshot row per domain, and the one before it for the change column. */
export async function getLatestSnapshots(
  supabase: SupabaseClient,
  siteId: string
): Promise<{ latest: CompetitorSnapshot[]; previous: Map<string, CompetitorSnapshot> }> {
  const { data } = await supabase
    .from('seo_competitor_snapshots')
    .select('domain, is_own, taken_at, organic_keywords, top3, top10, organic_etv, referring_domains, backlinks, top_pages, error, cost_usd')
    .eq('site_id', siteId)
    .order('taken_at', { ascending: false })
    .limit(120)
  const latest = new Map<string, CompetitorSnapshot>()
  const previous = new Map<string, CompetitorSnapshot>()
  for (const row of (data ?? []) as CompetitorSnapshot[]) {
    if (!latest.has(row.domain)) latest.set(row.domain, row)
    else if (!previous.has(row.domain)) previous.set(row.domain, row)
  }
  return { latest: [...latest.values()], previous }
}

/** Competitors' page-one keywords for the gap table. */
export async function getCompetitorKeywords(supabase: SupabaseClient, siteId: string): Promise<CompetitorKeywordRow[]> {
  const out: CompetitorKeywordRow[] = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabase
      .from('seo_competitor_keywords')
      .select('competitor_domain, keyword, position, url, search_volume, keyword_difficulty')
      .eq('site_id', siteId)
      .lte('position', 10)
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as CompetitorKeywordRow[]))
    if (!data || data.length < 1000) break
  }
  return out
}
