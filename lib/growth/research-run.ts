import { createClient } from '@/lib/supabase/service'
import { dataForSeoConfigured, getBacklinksSummary } from '@/lib/growth/dataforseo'
import {
  LABS_PRICE,
  competitorsForDomain,
  domainRankOverview,
  keywordOverview,
  keywordSuggestions,
  labsTaskCost,
  relatedKeywords,
  topPages,
  type ExpandedKeyword,
} from '@/lib/growth/labs'
import { addCompetitor, pullCompetitorKeywords } from '@/lib/growth/competitors'
import { apiBudgetExhausted, recordApiSpend } from '@/lib/growth/enrich'
import { newPageKey } from '@/lib/growth/autopilot/jobs'
import {
  KEYWORD_LOOKUP_LIMITS,
  MAX_COMPETITORS,
  SNAPSHOT_RANKED_LIMIT,
  SNAPSHOT_TOP_PAGES,
  normaliseDomain,
  parseSeeds,
  type FixDraft,
  type KeywordOrigin,
} from '@/lib/growth/research'
import type { SeoSite } from '@/lib/types'

/**
 * Research tab jobs (server only). Every DataForSEO call here is started by Rob
 * pressing a button, or by the weekly competitor snapshot for sites that have
 * competitors set. Each job records its cost on the row and in the site's
 * month-to-date spend, and stops when the site's monthly budget is used up.
 */

type Supabase = ReturnType<typeof createClient>

async function guard(supabase: Supabase, site: SeoSite) {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected: add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.')
  if (await apiBudgetExhausted(supabase, site)) {
    throw new Error(`${site.name} has used its monthly research budget. Raise it in the site settings to keep going.`)
  }
}

export type StoredKeyword = ExpandedKeyword & { origin: KeywordOrigin }

/** Keyword research for up to 5 seeds: exact metrics, suggestions and related searches. */
export async function runKeywordLookup(site: SeoSite, seedsText: string): Promise<{ id: string; count: number; costUsd: number }> {
  const supabase = createClient()
  const seeds = parseSeeds(seedsText)
  if (seeds.length === 0) throw new Error('Type at least one search phrase.')
  await guard(supabase, site)

  const overview = await keywordOverview(seeds)
  let cost = labsTaskCost(overview.length)
  const results: StoredKeyword[] = overview.map((k) => ({ ...k, origin: 'seed' }))
  // Seeds Labs has no data for still show, so Rob sees they were looked up.
  for (const seed of seeds) {
    if (!results.some((r) => r.keyword === seed)) {
      results.push({ keyword: seed, search_volume: null, keyword_difficulty: null, cpc: null, intent: null, origin: 'seed' })
    }
  }
  for (const seed of seeds) {
    const [suggestions, related] = await Promise.all([
      keywordSuggestions(seed, KEYWORD_LOOKUP_LIMITS.suggestions).catch(() => null),
      relatedKeywords(seed, KEYWORD_LOOKUP_LIMITS.related).catch(() => null),
    ])
    if (suggestions) {
      cost += labsTaskCost(suggestions.length)
      results.push(...suggestions.map((k) => ({ ...k, origin: 'suggestion' as const })))
    }
    if (related) {
      cost += labsTaskCost(related.length)
      results.push(...related.map((k) => ({ ...k, origin: 'related' as const })))
    }
  }

  const costUsd = Math.round(cost * 10000) / 10000
  const { data, error } = await supabase
    .from('seo_research_lookups')
    .insert({ site_id: site.id, kind: 'keywords', query: seeds.join(', '), results, cost_usd: costUsd })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  await recordApiSpend(site.id, costUsd)
  return { id: data.id as string, count: results.length, costUsd }
}

export interface SuggestedCompetitor {
  domain: string
  shared_keywords: number
  etv: number | null
}

/** Domains that share the most Google results with this site, saved for the picker. */
export async function runCompetitorSuggest(site: SeoSite): Promise<{ count: number; costUsd: number }> {
  const supabase = createClient()
  await guard(supabase, site)
  const own = normaliseDomain(site.domain)
  const found = await competitorsForDomain(own, 15)
  const costUsd = Math.round(labsTaskCost(found.length) * 10000) / 10000
  const results: SuggestedCompetitor[] = found
    .filter((c) => normaliseDomain(c.domain) !== own)
    .map((c) => ({ domain: normaliseDomain(c.domain), shared_keywords: c.intersections, etv: c.etv }))
  const { error } = await supabase
    .from('seo_research_lookups')
    .insert({ site_id: site.id, kind: 'competitor_suggest', query: own, results, cost_usd: costUsd })
  if (error) throw new Error(error.message)
  await recordApiSpend(site.id, costUsd)
  return { count: results.length, costUsd }
}

/** Track a competitor (at most five per site). Pulling its data waits for a snapshot. */
export async function trackCompetitor(site: SeoSite, domain: string, addedBy: 'manual' | 'labs'): Promise<string> {
  const supabase = createClient()
  const clean = normaliseDomain(domain)
  if (!clean || !clean.includes('.')) throw new Error('Enter a domain, like joblogic.com')
  if (clean === normaliseDomain(site.domain)) throw new Error('That is this site.')
  const { data } = await supabase.from('seo_competitors').select('domain, tracked').eq('site_id', site.id)
  const tracked = (data ?? []).filter((c) => c.tracked && c.domain !== clean)
  if (tracked.length >= MAX_COMPETITORS) {
    throw new Error(`${site.name} already tracks ${MAX_COMPETITORS} competitors. Stop tracking one first.`)
  }
  await addCompetitor(site.id, clean, addedBy)
  return clean
}

export async function untrackCompetitor(siteId: string, domain: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase
    .from('seo_competitors')
    .update({ tracked: false })
    .eq('site_id', siteId)
    .eq('domain', domain)
  if (error) throw new Error(error.message)
}

interface DomainResult {
  domain: string
  is_own: boolean
  /** Whole cost of this domain, shown on the row. */
  costUsd: number
  /** Part of the cost not already added to the site's spend by the keyword pull. */
  unrecordedUsd: number
  error: string | null
}

async function snapshotDomain(supabase: Supabase, site: SeoSite, domain: string, isOwn: boolean): Promise<DomainResult> {
  let cost = 0
  const errors: string[] = []
  const [overview, pages, links, ranked] = await Promise.all([
    domainRankOverview(domain).catch((e: unknown) => (errors.push(`overview: ${String(e)}`), null)),
    topPages(domain, SNAPSHOT_TOP_PAGES).catch((e: unknown) => (errors.push(`top pages: ${String(e)}`), null)),
    getBacklinksSummary(domain).catch(() => null),
    // Our own rankings come from Search Console, which is free and exact.
    isOwn
      ? Promise.resolve(null)
      : pullCompetitorKeywords(site.id, domain, SNAPSHOT_RANKED_LIMIT).catch(
          (e: unknown) => (errors.push(`keywords: ${String(e)}`), null)
        ),
  ])
  if (overview) cost += labsTaskCost(1)
  if (pages) cost += labsTaskCost(pages.length)
  if (links) cost += LABS_PRICE.backlinks_summary
  const unrecorded = cost
  // pullCompetitorKeywords records its own spend; count it on the row too.
  if (ranked !== null) cost += labsTaskCost(ranked)

  const costUsd = Math.round(cost * 10000) / 10000
  const error = errors.length > 0 ? errors.join('; ').slice(0, 500) : null
  await supabase.from('seo_competitor_snapshots').insert({
    site_id: site.id,
    domain,
    is_own: isOwn,
    organic_keywords: overview?.organic_keywords ?? null,
    top3: overview?.top3 ?? null,
    top10: overview?.top10 ?? null,
    organic_etv: overview?.etv ?? null,
    referring_domains: links?.referring_domains ?? null,
    backlinks: links?.backlinks ?? null,
    top_pages: pages ?? [],
    error,
    cost_usd: costUsd,
  })
  return { domain, is_own: isOwn, costUsd, unrecordedUsd: unrecorded, error }
}

/** Snapshot this site and every tracked competitor: footprint, top pages, links and keywords. */
export async function takeCompetitorSnapshot(site: SeoSite): Promise<{ domains: number; costUsd: number; failed: string[] }> {
  const supabase = createClient()
  await guard(supabase, site)
  const { data } = await supabase
    .from('seo_competitors')
    .select('domain')
    .eq('site_id', site.id)
    .eq('tracked', true)
    .order('created_at', { ascending: true })
    .limit(MAX_COMPETITORS)
  const competitors = (data ?? []).map((c) => c.domain as string)
  if (competitors.length === 0) throw new Error('Add at least one competitor first.')

  const results = await Promise.all([
    snapshotDomain(supabase, site, normaliseDomain(site.domain), true),
    ...competitors.map((d) => snapshotDomain(supabase, site, d, false)),
  ])
  const total = results.reduce((sum, r) => sum + r.costUsd, 0)
  await recordApiSpend(site.id, results.reduce((sum, r) => sum + r.unrecordedUsd, 0))
  return {
    domains: results.length,
    costUsd: Math.round(total * 10000) / 10000,
    failed: results.filter((r) => r.error).map((r) => r.domain),
  }
}

/** Weekly: snapshot every site that tracks competitors and has no snapshot from the last 6 days. */
export async function runWeeklySnapshots(): Promise<{ done: Array<{ site: string; costUsd: number }>; skipped: Array<{ site: string; reason: string }> }> {
  const supabase = createClient()
  const done: Array<{ site: string; costUsd: number }> = []
  const skipped: Array<{ site: string; reason: string }> = []
  const { data: comps } = await supabase.from('seo_competitors').select('site_id').eq('tracked', true)
  const siteIds = [...new Set((comps ?? []).map((c) => c.site_id as string))]
  if (siteIds.length === 0) return { done, skipped }
  const { data: sites } = await supabase.from('seo_sites').select('*').in('id', siteIds)
  const cutoff = new Date(Date.now() - 6 * 86400_000).toISOString()
  for (const site of (sites ?? []) as SeoSite[]) {
    const { data: recent } = await supabase
      .from('seo_competitor_snapshots')
      .select('id')
      .eq('site_id', site.id)
      .gte('taken_at', cutoff)
      .limit(1)
    if ((recent ?? []).length > 0) {
      skipped.push({ site: site.name, reason: 'snapshot taken this week' })
      continue
    }
    try {
      const r = await takeCompetitorSnapshot(site)
      done.push({ site: site.name, costUsd: r.costUsd })
    } catch (err) {
      skipped.push({ site: site.name, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { done, skipped }
}

/**
 * Queue keywords as fixes. Sites with no repo get them as "needs you". A fix
 * with the same title still waiting for this site is not added twice.
 */
export async function queueKeywordFixes(
  siteId: string,
  drafts: FixDraft[],
  source: 'research' | 'competitor_gap'
): Promise<{ added: number; duplicates: number }> {
  const supabase = createClient()
  if (drafts.length === 0) return { added: 0, duplicates: 0 }
  const { data: site } = await supabase.from('seo_sites').select('repo').eq('id', siteId).maybeSingle()
  const today = new Date().toISOString().slice(0, 10)
  const { data: existing } = await supabase
    .from('seo_fixes')
    .select('title, rank, report_date, status')
    .eq('site_id', siteId)
  const waiting = new Set(
    (existing ?? [])
      .filter((f) => ['open', 'building', 'pr_open', 'needs_rob'].includes(f.status as string))
      .map((f) => f.title as string)
  )
  // One page per search, however it is worded, including pages already built.
  const pages = new Set(
    (existing ?? [])
      .filter((f) => ['open', 'building', 'pr_open', 'needs_rob', 'merged'].includes(f.status as string))
      .flatMap((f) => newPageKey(f.title as string) ?? [])
  )
  let rank = (existing ?? [])
    .filter((f) => f.report_date === today)
    .reduce((max, f) => Math.max(max, Number(f.rank)), 0)
  const rows = []
  let duplicates = 0
  for (const d of drafts) {
    const page = newPageKey(d.title)
    if (waiting.has(d.title) || (page && pages.has(page))) {
      duplicates++
      continue
    }
    waiting.add(d.title)
    if (page) pages.add(page)
    rank += 1
    rows.push({
      site_id: siteId,
      report_date: today,
      rank,
      title: d.title,
      detail: d.detail,
      evidence: d.evidence,
      target: d.target,
      status: site?.repo ? 'open' : 'needs_rob',
      source,
    })
  }
  if (rows.length > 0) {
    const { error } = await supabase.from('seo_fixes').insert(rows)
    if (error) throw new Error(error.message)
  }
  return { added: rows.length, duplicates }
}
