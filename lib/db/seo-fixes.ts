import { createClient } from '@/lib/supabase/server'
import { jobRunning } from '@/lib/growth/autopilot/jobs'
import type { Outcome } from '@/lib/growth/autopilot/outcome'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export const SEO_FIX_STATUSES = ['open', 'building', 'pr_open', 'needs_rob', 'merged', 'closed', 'skipped', 'reverted'] as const
export type SeoFixStatus = (typeof SEO_FIX_STATUSES)[number]

export interface SeoFix {
  id: string
  site_id: string
  report_date: string
  rank: number
  title: string
  detail: string
  evidence: string | null
  target: string | null
  status: SeoFixStatus
  note: string | null
  pr_url: string | null
  pr_number: number | null
  requested_at: string | null
  run_url: string | null
  created_at: string
  updated_at: string
  not_before?: string | null
  hold_reason?: string | null
  auto_state?: 'merging' | 'deploying' | 'live' | 'reverting' | 'reverted' | null
  content_change?: unknown
  auto_job?: unknown
  live_at?: string | null
  outcome?: Outcome | null
  outcome_detail?: string | null
  outcome_final?: boolean
  site: { name: string; domain: string; repo: string | null; auto_seo?: boolean } | null
}

/**
 * True when this fix needs Rob. On a site with automatic SEO on, a PR only does
 * when it was held back. A check Trailhead OS is doing itself never does.
 */
export function waitsOnRob(f: Pick<SeoFix, 'status' | 'hold_reason' | 'site' | 'auto_job'>): boolean {
  if (f.status === 'needs_rob') return !jobRunning(f.auto_job)
  return f.status === 'pr_open' && (!f.site?.auto_seo || Boolean(f.hold_reason))
}

export async function getSeoFixes(supabase: SupabaseClient): Promise<SeoFix[]> {
  const { data, error } = await supabase
    .from('seo_fixes')
    .select('*, site:site_id(name, domain, repo, auto_seo)')
    .order('report_date', { ascending: false })
    .order('rank', { ascending: true })
    .limit(300)
  if (error) throw new Error(error.message)
  return (data ?? []) as SeoFix[]
}

/** Rob can park, reopen, or mark a manual fix done (merged) here. PRs, merges and closes are recorded by the fix builder. */
export async function setSeoFixStatus(
  supabase: SupabaseClient,
  id: string,
  status: Extract<SeoFixStatus, 'open' | 'skipped' | 'merged'>
): Promise<void> {
  const { error } = await supabase.from('seo_fixes').update({ status }).eq('id', id)
  if (error) throw new Error(error.message)
}

/** Record that Rob asked for these fixes to be built now, and the session that was started. */
export async function markSeoFixesRequested(
  supabase: SupabaseClient,
  ids: string[],
  runUrl: string | null
): Promise<void> {
  if (ids.length === 0) return
  const { error } = await supabase
    .from('seo_fixes')
    .update({ requested_at: new Date().toISOString(), run_url: runUrl })
    .in('id', ids)
  if (error) throw new Error(error.message)
}

/**
 * The fixes "Build all queued" sends: the top open fix for each site that has a
 * repo and no fix already building or waiting as a PR (one open fix PR per site).
 */
export function nextFixPerSite(fixes: SeoFix[]): SeoFix[] {
  const busy = new Set(
    fixes.filter((f) => f.status === 'building' || f.status === 'pr_open').map((f) => f.site_id)
  )
  const picked = new Map<string, SeoFix>()
  const open = fixes
    .filter((f) => f.status === 'open' && f.site?.repo && !busy.has(f.site_id))
    .sort((a, b) => a.report_date.localeCompare(b.report_date) || a.rank - b.rank)
  for (const fix of open) if (!picked.has(fix.site_id)) picked.set(fix.site_id, fix)
  return [...picked.values()]
}

/** Most fixes one Build selected press sends. Each becomes its own PR, built one after another in one Claude Code run. */
export const MAX_FIXES_PER_RUN = 10

export interface FixSelection {
  build: SeoFix[]
  skipped: Array<{ id: string; title: string; reason: string }>
}

/**
 * Checks the fixes Rob ticked on /growth/fixes. Each open fix with a repo is
 * built as its own PR, even when its site already has a fix PR open (Rob picked
 * them, so the one-per-site rule of the morning run does not apply). Anything
 * else is skipped with a plain reason. Order follows the queue: oldest report
 * first, then rank.
 */
export function pickSelectedFixes(fixes: SeoFix[], ids: string[]): FixSelection {
  const wanted = new Set(ids)
  const build: SeoFix[] = []
  const skipped: FixSelection['skipped'] = []
  const missing = new Set(ids)
  const ordered = fixes
    .filter((f) => wanted.has(f.id))
    .sort((a, b) => a.report_date.localeCompare(b.report_date) || a.rank - b.rank)
  for (const fix of ordered) {
    missing.delete(fix.id)
    if (fix.status !== 'open') skipped.push({ id: fix.id, title: fix.title, reason: 'not queued any more' })
    else if (!fix.site?.repo) skipped.push({ id: fix.id, title: fix.title, reason: `${fix.site?.name ?? 'site'} has no repo set` })
    else if (build.length >= MAX_FIXES_PER_RUN) skipped.push({ id: fix.id, title: fix.title, reason: `over the ${MAX_FIXES_PER_RUN} per run limit` })
    else build.push(fix)
  }
  for (const id of missing) skipped.push({ id, title: 'Unknown fix', reason: 'not found' })
  return { build, skipped }
}

/** Fixes waiting on Rob (a PR to review, or a manual step), for the Growth tab badge. */
export async function countWaitingFixes(supabase: SupabaseClient): Promise<number> {
  const { data } = await supabase
    .from('seo_fixes')
    .select('status, hold_reason, auto_job, site:site_id(auto_seo)')
    .in('status', ['pr_open', 'needs_rob'])
  return ((data ?? []) as unknown as SeoFix[]).filter(waitsOnRob).length
}

/** Live fixes for one site (not done), for the site page. */
export async function getSiteFixes(supabase: SupabaseClient, siteId: string): Promise<SeoFix[]> {
  const { data, error } = await supabase
    .from('seo_fixes')
    .select('*, site:site_id(name, domain, repo, auto_seo)')
    .eq('site_id', siteId)
    .in('status', ['pr_open', 'needs_rob', 'building', 'open'])
    .order('report_date', { ascending: true })
    .order('rank', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as SeoFix[]
}

/** Per-site counts of fixes waiting on Rob and fixes still to build, for the Sites cards. */
export async function getFixCountsBySite(
  supabase: SupabaseClient
): Promise<Map<string, { waiting: number; queued: number }>> {
  const { data } = await supabase
    .from('seo_fixes')
    .select('site_id, status, hold_reason, auto_job, site:site_id(auto_seo)')
    .in('status', ['pr_open', 'needs_rob', 'open', 'building'])
  const out = new Map<string, { waiting: number; queued: number }>()
  for (const row of (data ?? []) as unknown as SeoFix[]) {
    const c = out.get(row.site_id) ?? { waiting: 0, queued: 0 }
    if (waitsOnRob(row)) c.waiting++
    else if (row.status !== 'needs_rob') c.queued++
    out.set(row.site_id, c)
  }
  return out
}
