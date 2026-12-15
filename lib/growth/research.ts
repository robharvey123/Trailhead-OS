import { LABS_PRICE, labsTaskCost, type ExpandedKeyword } from '@/lib/growth/labs'
import { shortPath, type QueryPageRow } from '@/lib/growth/search-insights'

/**
 * Research tab maths (pure, unit tested): merge DataForSEO keyword data with
 * our own Search Console numbers, find competitor gaps, turn a keyword into a
 * fix for the queue, and estimate what each lookup costs.
 */

// ── Costs ────────────────────────────────────────────────────────────────────

/** DataForSEO bills in USD. Rough conversion for showing pence on screen. */
export const USD_TO_GBP = 0.79

export const KEYWORD_LOOKUP_LIMITS = { suggestions: 150, related: 100 } as const
export const SNAPSHOT_RANKED_LIMIT = 500
export const SNAPSHOT_TOP_PAGES = 10
export const MAX_COMPETITORS = 5

/** Most a keyword lookup can cost: one overview for the seeds, plus full suggestion and related pages per seed. */
export function estimateKeywordLookupUsd(seeds = 1): number {
  return (
    labsTaskCost(seeds) +
    seeds * (labsTaskCost(KEYWORD_LOOKUP_LIMITS.suggestions) + labsTaskCost(KEYWORD_LOOKUP_LIMITS.related))
  )
}

/** Most one domain costs in a snapshot: overview, top pages, ranked keywords, backlinks. */
export function estimateDomainSnapshotUsd(): number {
  return (
    labsTaskCost(1) +
    labsTaskCost(SNAPSHOT_TOP_PAGES) +
    labsTaskCost(SNAPSHOT_RANKED_LIMIT) +
    LABS_PRICE.backlinks_summary
  )
}

/** A snapshot covers our own domain plus each tracked competitor. */
export function estimateSnapshotUsd(competitors: number): number {
  return estimateDomainSnapshotUsd() * (competitors + 1)
}

/** Suggesting competitors is one Labs call of up to 15 domains. */
export function estimateSuggestUsd(): number {
  return labsTaskCost(15)
}

/** "about 4p" or "about £1.20", from a USD amount. */
export function formatCostGbp(usd: number): string {
  const pence = usd * USD_TO_GBP * 100
  if (pence < 1) return 'under 1p'
  if (pence < 100) return `about ${Math.round(pence)}p`
  return `about £${(pence / 100).toFixed(2)}`
}

// ── Domains and keywords ─────────────────────────────────────────────────────

/** "https://www.Example.co.uk/page" becomes "example.co.uk". */
export function normaliseDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '')
}

const QUESTION_START = /^(how|what|why|when|where|which|who|can|do|does|is|are|should|will)\b/

export function isQuestion(keyword: string): boolean {
  return QUESTION_START.test(keyword.trim().toLowerCase())
}

/** Seeds from a box: comma or new line separated, lower case, unique, at most 5. */
export function parseSeeds(text: string): string[] {
  const seen = new Set<string>()
  for (const raw of text.split(/[,\n]/)) {
    const seed = raw.trim().toLowerCase().replace(/\s+/g, ' ')
    if (seed) seen.add(seed)
  }
  return [...seen].slice(0, 5)
}

// ── Our Search Console numbers per search ────────────────────────────────────

export interface OurQuery {
  clicks: number
  impressions: number
  /** Impression-weighted average position. */
  position: number | null
  /** The page Google shows most for this search. */
  page: string | null
}

/** Search Console rows from the last `days` before the latest date, summed per search. */
export function gscByQuery(rows: QueryPageRow[], days = 28): Map<string, OurQuery> {
  let latest = ''
  for (const r of rows) if (r.date > latest) latest = r.date
  if (!latest) return new Map()
  const start = new Date(`${latest}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - (days - 1))
  const from = start.toISOString().slice(0, 10)

  const acc = new Map<string, { clicks: number; impressions: number; weighted: number; pages: Map<string, number> }>()
  for (const r of rows) {
    if (r.date < from) continue
    const key = r.query.trim().toLowerCase()
    const a = acc.get(key) ?? { clicks: 0, impressions: 0, weighted: 0, pages: new Map<string, number>() }
    a.clicks += r.clicks
    a.impressions += r.impressions
    a.weighted += (r.position ?? 0) * r.impressions
    a.pages.set(r.page, (a.pages.get(r.page) ?? 0) + r.impressions)
    acc.set(key, a)
  }
  const out = new Map<string, OurQuery>()
  for (const [query, a] of acc) {
    let page: string | null = null
    let best = -1
    for (const [p, imp] of a.pages) {
      if (imp > best) {
        best = imp
        page = p
      }
    }
    out.set(query, {
      clicks: a.clicks,
      impressions: a.impressions,
      position: a.impressions > 0 ? Math.round((a.weighted / a.impressions) * 10) / 10 : null,
      page,
    })
  }
  return out
}

// ── Stages and opportunity ───────────────────────────────────────────────────

export type Stage = 'top3' | 'page_one' | 'nearly' | 'not_yet' | 'not_ranking'

export const STAGE_LABEL: Record<Stage, string> = {
  top3: 'Top 3',
  page_one: 'Page one',
  nearly: 'Nearly there',
  not_yet: 'Too far down',
  not_ranking: 'Not showing',
}

export function stageFor(position: number | null): Stage {
  if (position === null) return 'not_ranking'
  if (position <= 3) return 'top3'
  if (position <= 10) return 'page_one'
  if (position <= 20) return 'nearly'
  return 'not_yet'
}

const STAGE_WEIGHT: Record<Stage, number> = {
  top3: 0.1,
  page_one: 0.6,
  nearly: 1,
  not_yet: 0.7,
  not_ranking: 0.5,
}

/**
 * How worth chasing a keyword is: monthly searches, discounted by difficulty
 * and by how far away we are. Page two scores highest because it is closest.
 */
export function opportunity(volume: number | null, difficulty: number | null, stage: Stage): number {
  const v = volume ?? 0
  const kd = Math.min(100, Math.max(0, difficulty ?? 50))
  return Math.round(v * (1 - (kd / 100) * 0.7) * STAGE_WEIGHT[stage])
}

export type KeywordOrigin = 'seed' | 'suggestion' | 'related'

export interface ResearchRow {
  keyword: string
  origin: KeywordOrigin
  search_volume: number | null
  keyword_difficulty: number | null
  cpc: number | null
  intent: string | null
  question: boolean
  our_position: number | null
  our_impressions: number
  our_page: string | null
  stage: Stage
  opportunity: number
}

/** Labs keywords with our own position from Search Console, best opportunity first. */
export function mergeWithGsc(
  keywords: Array<ExpandedKeyword & { origin: KeywordOrigin }>,
  ours: Map<string, OurQuery>
): ResearchRow[] {
  const seen = new Set<string>()
  const out: ResearchRow[] = []
  for (const k of keywords) {
    const keyword = k.keyword.trim().toLowerCase()
    if (!keyword || seen.has(keyword)) continue
    seen.add(keyword)
    const our = ours.get(keyword)
    const stage = stageFor(our?.position ?? null)
    out.push({
      keyword,
      origin: k.origin,
      search_volume: k.search_volume,
      keyword_difficulty: k.keyword_difficulty,
      cpc: k.cpc,
      intent: k.intent,
      question: isQuestion(keyword),
      our_position: our?.position ?? null,
      our_impressions: our?.impressions ?? 0,
      our_page: our?.page ?? null,
      stage,
      opportunity: opportunity(k.search_volume, k.keyword_difficulty, stage),
    })
  }
  return out.sort((a, b) => b.opportunity - a.opportunity || (b.search_volume ?? 0) - (a.search_volume ?? 0))
}

export interface NearRow {
  keyword: string
  position: number
  impressions: number
  clicks: number
  page: string | null
}

/** Searches we already show for at 8 to 20, most seen first. Free: Search Console only. */
export function nearPageOne(ours: Map<string, OurQuery>, minImpressions = 10, limit = 25): NearRow[] {
  const out: NearRow[] = []
  for (const [keyword, q] of ours) {
    if (q.position === null || q.position < 8 || q.position > 20 || q.impressions < minImpressions) continue
    out.push({ keyword, position: q.position, impressions: q.impressions, clicks: q.clicks, page: q.page })
  }
  return out.sort((a, b) => b.impressions - a.impressions).slice(0, limit)
}

// ── Competitor gap ───────────────────────────────────────────────────────────

export interface CompetitorKeywordRow {
  competitor_domain: string
  keyword: string
  position: number | null
  url: string | null
  search_volume: number | null
  keyword_difficulty: number | null
}

export interface GapRow {
  keyword: string
  search_volume: number | null
  keyword_difficulty: number | null
  competitors: Array<{ domain: string; position: number | null; url: string | null }>
  our_position: number | null
  our_page: string | null
  stage: Stage
  opportunity: number
}

/**
 * Searches where a tracked competitor is on page one and we are not. Ranked by
 * how many competitors share it, then by opportunity.
 */
export function buildGap(
  rows: CompetitorKeywordRow[],
  ours: Map<string, OurQuery>,
  tracked: string[],
  limit = 200
): GapRow[] {
  const trackedSet = new Set(tracked.map(normaliseDomain))
  const byKeyword = new Map<string, GapRow>()
  for (const r of rows) {
    if (!trackedSet.has(normaliseDomain(r.competitor_domain))) continue
    if (r.position === null || r.position > 10) continue
    const keyword = r.keyword.trim().toLowerCase()
    const our = ours.get(keyword)
    const stage = stageFor(our?.position ?? null)
    if (stage === 'top3' || stage === 'page_one') continue
    const entry =
      byKeyword.get(keyword) ??
      ({
        keyword,
        search_volume: r.search_volume,
        keyword_difficulty: r.keyword_difficulty,
        competitors: [],
        our_position: our?.position ?? null,
        our_page: our?.page ?? null,
        stage,
        opportunity: 0,
      } satisfies GapRow)
    if (!entry.competitors.some((c) => c.domain === r.competitor_domain)) {
      entry.competitors.push({ domain: r.competitor_domain, position: r.position, url: r.url })
    }
    entry.search_volume ??= r.search_volume
    entry.keyword_difficulty ??= r.keyword_difficulty
    byKeyword.set(keyword, entry)
  }
  const out = [...byKeyword.values()]
  for (const g of out) {
    g.competitors.sort((a, b) => (a.position ?? 99) - (b.position ?? 99))
    g.opportunity = opportunity(g.search_volume, g.keyword_difficulty, g.stage)
  }
  return out
    .sort((a, b) => b.competitors.length - a.competitors.length || b.opportunity - a.opportunity)
    .slice(0, limit)
}

// ── Into the fix queue ───────────────────────────────────────────────────────

export interface FixDraft {
  title: string
  detail: string
  evidence: string
  target: string
}

export interface FixSource {
  keyword: string
  search_volume: number | null
  keyword_difficulty: number | null
  our_position: number | null
  our_page: string | null
  competitors?: Array<{ domain: string; position: number | null }>
}

/**
 * A keyword becomes one fix the builder can act on: lift the page Google
 * already shows for it, or write a new page when we have none.
 */
export function fixFromKeyword(k: FixSource): FixDraft {
  const facts: string[] = []
  if (k.search_volume !== null) facts.push(`${k.search_volume.toLocaleString('en-GB')} UK searches a month`)
  if (k.keyword_difficulty !== null) facts.push(`difficulty ${k.keyword_difficulty}/100`)
  if (k.our_position !== null) facts.push(`we sit at ${k.our_position}`)
  else facts.push('we do not show for it yet')
  const rivals = (k.competitors ?? [])
    .slice(0, 3)
    .map((c) => `${c.domain}${c.position !== null ? ` is #${c.position}` : ''}`)
  if (rivals.length > 0) facts.push(rivals.join(', '))
  const evidence = `${facts.join('; ')}.`

  if (k.our_page && k.our_position !== null && k.our_position <= 30) {
    const path = shortPath(k.our_page)
    return {
      title: `Lift "${k.keyword}" onto page one`,
      detail: `Google already shows ${path} for "${k.keyword}". Work the phrase into the title, H1 and an early paragraph, add a section that answers it fully, and link to the page from two related pages.`,
      evidence,
      target: path,
    }
  }
  return {
    title: `New page for "${k.keyword}"`,
    detail: `No page targets "${k.keyword}". Add a page (or a blog post) built around it: the phrase in the title, H1 and URL, a direct answer near the top, and links from the most related existing pages.`,
    evidence,
    target: 'new page',
  }
}
