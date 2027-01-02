import { createServiceClient } from '@/lib/supabase/service'
import { MAX_FIXES_PER_RUN, type SeoFix } from '@/lib/db/seo-fixes'
import { fireFixRoutine, fixRoutineConfigured } from '@/lib/growth/fix-routine'
import { syncFixPrStatuses } from '@/lib/growth/fix-pr-status'
import { normaliseDaily, normaliseQueryPage, type DailyPoint, type QueryPageRow } from '@/lib/growth/search-insights'
import { appUrl, sendAlertEmail } from '@/lib/monitoring/alert'
import { claimRequest, readAgent, recordPass } from './agent-run'
import { deployState, mergePr, openRevertPr, readPr } from './github'
import { runJobs } from './jobs-run'
import { fetchLivePage } from './live-page'
import { addDays, judgeOutcome, outcomeAction, pageAddresses, reworkQueries } from './outcome'
import { applyBlogChange, blogProblem, decideMerge, judgeLive, pageHealth, parseBlogChange, parseChecks, parseLiveTarget, type BlogText } from './rules'
import { buildable, londonNow, MAX_ATTEMPTS, weeklyEmail, type AutoEvent } from './schedule'

/**
 * Automatic SEO. Runs every 10 minutes from /api/cron/growth-autopilot and, in
 * order: finishes changes already going live (or undoes them), merges the next
 * ready one per site, starts the builder on queued fixes, measures results
 * once a day, does the checks in jobs.ts and emails Rob once a week. One change per site is in flight at a
 * time, so a broken page always has one suspect. See docs/seo-autopilot.md.
 */

type Db = ReturnType<typeof createServiceClient>

export interface AutoSite {
  id: string
  name: string
  domain: string
  repo: string | null
  auto_seo: boolean
}

export interface AutoFix extends SeoFix {
  build_attempts: number
  checks: unknown
  live_target: unknown
  content_undo: BlogText | null
  held_sha: string | null
  auto_merged: boolean
  merge_sha: string | null
  merged_at: string | null
  live_check: { started?: string; broken?: number; before?: number; newPage?: boolean; branch?: string; deploy?: string } | null
  revert_pr_url: string | null
  follow_up_of: string | null
}

const MIN = 60_000
const minutesSince = (iso: string | null | undefined, now: Date) => (iso ? (now.getTime() - Date.parse(iso)) / MIN : Infinity)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** How long a change gets to appear on the live page before Rob is told. */
const SHOW_WITHIN_MIN = 60
/** How long a deploy may report nothing before the page is checked anyway. */
const DEPLOY_WAIT_MIN = 20

async function update(db: Db, id: string, patch: Record<string, unknown>) {
  const { error } = await db.from('seo_fixes').update(patch).eq('id', id)
  if (error) throw new Error(error.message)
}

async function log(db: Db, kind: string, fix: Pick<AutoFix, 'id' | 'site_id'> | null, detail: string, dedupe?: string): Promise<boolean> {
  const { error } = await db.from('seo_auto_events').insert({ kind, fix_id: fix?.id ?? null, site_id: fix?.site_id ?? null, detail, dedupe_key: dedupe ?? null })
  if (error && error.code === '23505') return false
  if (error) throw new Error(error.message)
  return true
}

async function hold(db: Db, fix: AutoFix, why: string, sha: string | null = null) {
  await update(db, fix.id, { hold_reason: why, held_sha: sha })
  await log(db, 'held', fix, `${fix.title}: ${why}`)
}

const targetOf = (fix: AutoFix) => parseLiveTarget(fix.live_target, fix.target)

/** The switch and the agent's pause are read again right before anything is merged or published, so either stops the very next step. */
async function stillOn(db: Db, siteId: string): Promise<boolean> {
  if ((await readAgent(db)).stopped) return false
  const { data } = await db.from('seo_sites').select('auto_seo').eq('id', siteId).single()
  return data?.auto_seo === true
}

/* ---------- Going live ---------- */

/** Publishes a trailheadholdings.uk blog edit, keeping the old text so it can be put back. */
export async function publishBlogChange(db: Db, fix: AutoFix, auto: boolean): Promise<{ ok: true } | { ok: false; why: string }> {
  const change = parseBlogChange(fix.content_change)
  if (!change) return { ok: false, why: 'The blog edit is not in a form that can be published.' }
  if (!/(^|\.)trailheadholdings\.uk$/.test(fix.site?.domain ?? '')) return { ok: false, why: 'Blog edits like this only work on trailheadholdings.uk.' }
  const { data: post, error } = await db.from('blog_posts').select('id, title, excerpt, body, updated_at').eq('slug', change.slug).eq('published', true).maybeSingle()
  if (error) throw new Error(error.message)
  if (!post) return { ok: false, why: `There is no published post called ${change.slug}.` }
  const before: BlogText = { title: post.title, excerpt: post.excerpt, body: post.body }
  const next = applyBlogChange(before, change)
  if (!next.ok) return next
  const problem = auto ? blogProblem(before, next.post) : null
  if (problem) return { ok: false, why: problem }

  const now = new Date().toISOString()
  // The undo copy is saved first, so there is never a published edit without one.
  await update(db, fix.id, { content_undo: before })
  const { data: saved, error: saveErr } = await db
    .from('blog_posts')
    .update({ ...next.post, updated_at: now })
    .eq('id', post.id)
    .eq('updated_at', post.updated_at)
    .select('id')
  if (saveErr) throw new Error(saveErr.message)
  if (!saved?.length) return { ok: false, why: 'The post was edited while this was publishing. Try again.' }
  await update(db, fix.id, { status: 'merged', auto_state: 'deploying', auto_merged: auto, merged_at: now, hold_reason: null, live_check: { before: 200 } })
  await log(db, 'merged', fix, fix.title)
  return { ok: true }
}

/** Merges or publishes the next ready fix on one site. Returns PRs the builder must look at again. */
async function mergeNext(db: Db, site: AutoSite, fixes: AutoFix[], out: AutopilotResult): Promise<AutoFix[]> {
  const mine = fixes.filter((f) => f.site_id === site.id)
  const recheck: AutoFix[] = []
  if (mine.some((f) => ['merging', 'deploying', 'reverting'].includes(f.auto_state ?? ''))) return recheck

  for (const fix of mine.filter((f) => f.status === 'pr_open').sort(oldestFirst)) {
    if (!fix.pr_url) {
      if (!fix.content_change || fix.hold_reason) continue
      if (!(await stillOn(db, site.id))) return []
      const done = await publishBlogChange(db, fix, true)
      if (done.ok) {
        out.merged++
        return recheck
      }
      await hold(db, fix, done.why)
      continue
    }

    const { pr, files } = await readPr(fix.pr_url)
    // A hold sticks until the PR itself changes. One the builder set has no
    // commit against it, and only Rob can release that.
    if (fix.hold_reason && (!fix.held_sha || fix.held_sha === pr.head.sha)) continue
    const target = targetOf(fix)
    const decision = decideMerge({ repo: site.repo ?? '', pr, files, checks: parseChecks(fix.checks), target })
    if (decision.action === 'wait') continue
    if (decision.action === 'recheck') {
      if (fix.hold_reason) {
        // The PR moved on since it was held, so the old reason no longer stands.
        await update(db, fix.id, { hold_reason: null, held_sha: null })
        fix.hold_reason = null
      }
      recheck.push(fix)
      continue
    }
    if (decision.action === 'hold') {
      await hold(db, fix, decision.why, pr.head.sha)
      out.held++
      continue
    }

    // How the page and homepage look now, so a fault that was already there is
    // never blamed on the change.
    const tag = pr.head.sha.slice(0, 8)
    const path = target!.path
    const [home, page] = await Promise.all([fetchLivePage(site.domain, '/', tag), fetchLivePage(site.domain, path, tag)])
    const homeNow = pageHealth(home)
    const pageNow = pageHealth(page)
    const isNew = target!.newPage && page.status === 404
    if (!homeNow.ok || (!pageNow.ok && !isNew)) {
      const why = !homeNow.ok ? `homepage: ${homeNow.why}` : !pageNow.ok ? pageNow.why : ''
      await hold(db, fix, `The live site could not be checked before merging (${why}).`, pr.head.sha)
      out.held++
      continue
    }

    if (!(await stillOn(db, site.id))) return []
    // Claim it, so two overlapping runs can never both merge.
    const { data: claimed, error } = await db
      .from('seo_fixes')
      .update({ auto_state: 'merging', live_check: { before: page.status, newPage: isNew, branch: pr.base.ref, started: new Date().toISOString() } })
      .eq('id', fix.id)
      .eq('status', 'pr_open')
      .is('auto_state', null)
      .select('id')
    if (error) throw new Error(error.message)
    if (!claimed?.length) continue

    const merged = await mergePr(fix.pr_url, pr.head.sha, fix.title)
    if (!merged.ok) {
      await update(db, fix.id, { auto_state: null })
      await hold(db, fix, merged.message, pr.head.sha)
      out.held++
      continue
    }
    await update(db, fix.id, {
      status: 'merged',
      auto_state: 'deploying',
      auto_merged: true,
      merge_sha: merged.mergeSha,
      merged_at: new Date().toISOString(),
      hold_reason: null,
      held_sha: null,
    })
    await log(db, 'merged', fix, fix.title)
    out.merged++
    return recheck
  }
  return recheck
}

/** A run that stopped between claiming and recording the merge: ask GitHub what happened. */
async function recoverMerging(db: Db, fix: AutoFix, now: Date) {
  if (minutesSince(fix.updated_at, now) < 10 || !fix.pr_url) return
  const { pr } = await readPr(fix.pr_url)
  if (pr.merged) {
    await update(db, fix.id, { status: 'merged', auto_state: 'deploying', auto_merged: true, merge_sha: pr.merge_commit_sha, merged_at: now.toISOString() })
    await log(db, 'merged', fix, fix.title)
  } else await update(db, fix.id, { auto_state: null })
}

/** Undoes a change: a reverse PR for code, the saved text for a blog post. */
export async function undoFix(db: Db, fix: AutoFix, why: string): Promise<void> {
  if (fix.content_undo && !fix.pr_url) {
    const change = parseBlogChange(fix.content_change)
    const before = fix.content_undo
    const { data: post } = await db.from('blog_posts').select('id, title, excerpt, body').eq('slug', change?.slug ?? '').maybeSingle()
    const applied = change ? applyBlogChange(before, change) : null
    // Only put the old text back if nobody has edited the post since.
    if (!post || !applied?.ok || post.body !== applied.post.body || post.title !== applied.post.title) throw new Error('the post has been edited since, so it was left alone')
    const { error } = await db.from('blog_posts').update({ ...before, updated_at: new Date().toISOString() }).eq('id', post.id)
    if (error) throw new Error(error.message)
  } else {
    if (!fix.pr_url) throw new Error('there is no PR to undo')
    let url = fix.revert_pr_url
    if (!url) {
      url = await openRevertPr(fix.pr_url, why)
      await update(db, fix.id, { revert_pr_url: url, auto_state: 'reverting' })
    }
    const merged = await mergePr(url, null, `Undo: ${fix.title}`)
    if (!merged.ok) throw new Error(merged.message)
  }
  await update(db, fix.id, { status: 'reverted', auto_state: 'reverted', note: `Undone: ${why}.` })
  await log(db, 'undone', fix, `${fix.title}: ${why}`)
}

async function undoOrTell(db: Db, fix: AutoFix, why: string, out: AutopilotResult, now: Date, urgent: boolean) {
  try {
    await undoFix(db, fix, why)
    out.undone++
    if (urgent) {
      await sendAlertEmail(`${fix.site?.name}: a search change was undone`, [`"${fix.title}" was undone because ${why}.`, 'The site is back to how it was. Nothing for you to do.', `${appUrl()}/growth/fixes`])
    }
  } catch (err) {
    // Try again on the next runs for half an hour, then it needs a person.
    const live = fix.live_check ?? {}
    const started = live.started && fix.auto_state === 'reverting' ? live.started : now.toISOString()
    if (fix.auto_state !== 'reverting') {
      await update(db, fix.id, { auto_state: 'reverting', live_check: { ...live, started }, note: why })
      return
    }
    if (minutesSince(started, now) < 30) return
    await update(db, fix.id, { auto_state: 'live', status: 'needs_rob', note: `Undo this by hand: ${why}. The automatic undo failed: ${message(err)}`, hold_reason: 'The automatic undo failed.' })
    await log(db, 'undo_failed', fix, `${fix.title}: ${message(err)}`)
    await sendAlertEmail(`${fix.site?.name}: a search change needs undoing by hand`, [`"${fix.title}" should come off the site because ${why}, but the automatic undo failed: ${message(err)}`, fix.revert_pr_url ?? fix.pr_url ?? '', `${appUrl()}/growth/fixes`])
  }
}

/** Checks a merged change on the live site. Runs even if the switch has since gone off, so nothing is left half done. */
async function checkLive(db: Db, site: AutoSite, fix: AutoFix, out: AutopilotResult, now: Date) {
  const waited = minutesSince(fix.merged_at, now)
  const live = fix.live_check ?? {}
  let deployed = !fix.merge_sha
  let waiting = false
  if (fix.merge_sha && site.repo) {
    const state = await deployState(site.repo, fix.merge_sha, live.branch ?? 'main')
    if (state === 'failed') return undoOrTell(db, fix, 'the site failed to deploy with it', out, now, true)
    // No word from Vercel yet, or GitHub would not say. The page itself can
    // still prove the change is live, but nothing is judged broken this early.
    waiting = (state === 'pending' || state === 'unknown') && waited < DEPLOY_WAIT_MIN
    live.deploy = state
    deployed = state === 'success'
  }
  const target = targetOf(fix)
  const path = target?.path ?? '/'
  const tag = `${(fix.merge_sha ?? fix.id).slice(0, 8)}-${Math.round(now.getTime() / 1000)}`
  const [page, home] = await Promise.all([fetchLivePage(site.domain, path, tag), fetchLivePage(site.domain, '/', tag)])
  const verdict = judgeLive(page, home, target?.expect ?? [])
  if (waiting && (verdict.result !== 'ok' || !target?.expect.length)) return

  if (verdict.result === 'ok') {
    await update(db, fix.id, { auto_state: 'live', live_at: now.toISOString(), live_check: { ...live, broken: 0 } })
    await log(db, 'live', fix, fix.title)
    out.live++
    return
  }
  if (verdict.result === 'broken') {
    // A new page is a 404 until its deploy lands, so that alone proves nothing yet.
    if (!deployed && live.newPage && page.status === 404 && waited < SHOW_WITHIN_MIN) return
    // Seen twice, 10 minutes apart, before anything is undone.
    const broken = (live.broken ?? 0) + 1
    if (broken >= 2) return undoOrTell(db, fix, verdict.why, out, now, true)
    await update(db, fix.id, { live_check: { ...live, broken } })
    return
  }
  if (waited < SHOW_WITHIN_MIN) return
  // Merged and not broken, but not proven live either. Said once; results are
  // still measured from today.
  await update(db, fix.id, { auto_state: 'live', live_at: now.toISOString(), status: 'needs_rob', note: `Merged, but ${verdict.why}. Check the page, then tick it off.` })
  await log(db, 'not_showing', fix, `${fix.title}: ${verdict.why}`)
}

/* ---------- Building ---------- */

async function startBuilds(db: Db, fixes: AutoFix[], recheck: AutoFix[], out: AutopilotResult, now: Date) {
  if (!fixRoutineConfigured()) return
  const { picks, giveUp } = buildable(fixes, recheck, now, MAX_FIXES_PER_RUN)
  for (const f of giveUp) {
    const fix = f as AutoFix
    const why = `The builder tried this ${MAX_ATTEMPTS} times without finishing it.`
    if (fix.status === 'pr_open') await hold(db, fix, why, null)
    else {
      await update(db, fix.id, { status: 'needs_rob', note: why })
      await log(db, 'held', fix, `${fix.title}: ${why}`)
    }
  }
  if (picks.length === 0) return
  const on = await Promise.all([...new Set(picks.map((f) => f.site_id))].map(async (id) => [id, await stillOn(db, id)] as const))
  const allowed = new Map(on)
  const go = picks.filter((f) => allowed.get(f.site_id)) as AutoFix[]
  if (go.length === 0) return
  const { sessionUrl } = await fireFixRoutine(go.map((f) => f.id), true)
  for (const f of go) await update(db, f.id, { requested_at: now.toISOString(), run_url: sessionUrl, build_attempts: f.build_attempts + 1 })
  out.started = go.length
}

/* ---------- Results ---------- */

async function pageRows(db: Db, site: AutoSite, path: string, since: string): Promise<QueryPageRow[]> {
  const rows: QueryPageRow[] = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db
      .from('seo_gsc_query_page')
      .select('date, query, page, clicks, impressions, position')
      .eq('site_id', site.id)
      .in('page', pageAddresses(site.domain, path))
      .gte('date', since)
      .order('date')
      .order('query')
      .order('page')
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...normaliseQueryPage(data ?? []))
    if (!data || data.length < 1000) break
  }
  return rows
}

async function queueRework(db: Db, site: AutoSite, fix: AutoFix, detail: string, rows: QueryPageRow[], liveDate: string, now: Date): Promise<boolean> {
  const today = now.toISOString().slice(0, 10)
  const { data: existing, error } = await db.from('seo_fixes').select('rank, follow_up_of, report_date').eq('site_id', site.id).or(`report_date.eq.${today},follow_up_of.eq.${fix.id}`)
  if (error) throw new Error(error.message)
  if ((existing ?? []).some((e) => e.follow_up_of === fix.id)) return false
  const rank = Math.max(50, ...(existing ?? []).filter((e) => e.report_date === today).map((e) => Number(e.rank))) + 1
  const path = targetOf(fix)?.path ?? fix.target
  const queries = reworkQueries(rows, addDays(liveDate, 1))
  const { error: insErr } = await db.from('seo_fixes').insert({
    site_id: site.id,
    report_date: today,
    rank,
    title: `Second try: ${fix.title}`.slice(0, 200),
    detail: [
      `An earlier change to ${path} did not lift it: "${fix.title}"${fix.pr_number ? ` (PR #${fix.pr_number})` : ''}. What it did: ${fix.detail}`,
      queries.length ? `Searches the page is shown for now: ${queries.join('; ')}.` : 'Google shows the page for very few searches so far.',
      'Read the page as it is now and make one different improvement: answer the top search directly near the top, sharpen the title and description to match it, or add links to it from the site’s strongest related pages. Do not repeat the earlier change or start a second page on the same topic. If the page already does all of this, set status skipped with a note.',
    ].join('\n\n'),
    evidence: detail,
    target: path,
    status: site.repo ? 'open' : 'needs_rob',
    source: 'rework',
    follow_up_of: fix.id,
  })
  if (insErr) throw new Error(insErr.message)
  return true
}

async function measure(db: Db, sites: AutoSite[], out: AutopilotResult, now: Date) {
  const since = addDays(now.toISOString().slice(0, 10), -120)
  const { data, error } = await db
    .from('seo_fixes')
    .select('*, site:site_id(name, domain, repo, auto_seo)')
    .in('status', ['merged', 'needs_rob'])
    .eq('outcome_final', false)
    .not('live_at', 'is', null)
    .gte('live_at', since)
    .limit(500)
  if (error) throw new Error(error.message)
  const due = (data ?? []) as unknown as AutoFix[]
  const undoneOn = new Set<string>()
  const reworkedOn = new Set<string>()
  for (const site of sites) {
    const mine = due.filter((f) => f.site_id === site.id)
    if (mine.length === 0) continue
    const { data: dailyRaw, error: dErr } = await db.from('seo_gsc_daily').select('date, clicks, impressions, position').eq('site_id', site.id).gte('date', since).order('date')
    if (dErr) throw new Error(dErr.message)
    const daily: DailyPoint[] = normaliseDaily(dailyRaw ?? [])
    const { data: laterRaw } = await db.from('seo_fixes').select('id, target, live_target, live_at').eq('site_id', site.id).eq('status', 'merged').not('live_at', 'is', null)
    const all = (laterRaw ?? []) as unknown as AutoFix[]

    for (const fix of mine) {
      const target = targetOf(fix)
      if (!target) continue // A page the builder never named: nothing to measure.
      const liveDate = fix.live_at!.slice(0, 10)
      const rows = await pageRows(db, site, target.path, addDays(liveDate, -28))
      const r = judgeOutcome({ liveDate, rows, siteDaily: daily })
      const same = (f: AutoFix) => targetOf(f)?.path.replace(/\/+$/, '') === target.path.replace(/\/+$/, '')
      const action = outcomeAction({
        outcome: r.outcome,
        final: r.final,
        autoMerged: fix.auto_merged && site.auto_seo,
        isFollowUp: fix.follow_up_of !== null,
        laterChangeOnPage: all.some((f) => f.id !== fix.id && f.live_at! > fix.live_at! && same(f)),
      })
      // At most one of each per site per day, so a site never lurches. The
      // rest keep their turn for tomorrow.
      if (action === 'undo' && undoneOn.has(site.id)) continue
      if (action === 'rework' && reworkedOn.has(site.id)) continue
      await update(db, fix.id, { outcome: r.outcome, outcome_detail: r.detail, outcome_at: now.toISOString(), outcome_final: r.final })
      out.measured++
      if (r.final) await log(db, `result_${r.outcome}`, fix, `${fix.title}: ${r.detail}`, `result:${fix.id}`)
      if (action === 'undo') {
        undoneOn.add(site.id)
        await undoOrTell(db, fix, 'the page fell in Google after it', out, now, false)
      } else if (action === 'rework' && (await queueRework(db, site, fix, r.detail, rows, liveDate, now))) {
        reworkedOn.add(site.id)
        await log(db, 'reworked', fix, fix.title)
      }
    }
  }
}

/* ---------- Weekly email ---------- */

async function emailWeek(db: Db, sites: AutoSite[], now: Date): Promise<boolean> {
  const london = londonNow(now)
  const { data: plan } = await db.from('seo_weekly_plans').select('headline, status, items').eq('week_start', london.monday).maybeSingle()
  // Monday only. It waits for the plan until 11:00, then goes without it.
  if (london.weekday !== 1 || london.hour < 8 || (!plan && london.hour < 11)) return false
  const since = new Date(now.getTime() - 7 * 24 * 60 * MIN).toISOString()
  const [{ data: events, error }, { data: waiting }] = await Promise.all([
    db.from('seo_auto_events').select('kind, detail, site_id, created_at').gte('created_at', since).order('created_at').limit(1000),
    db.from('seo_fixes').select('status, title, hold_reason, note, auto_job, site:site_id(name, domain, repo, auto_seo)').in('status', ['pr_open', 'needs_rob']),
  ])
  if (error) throw new Error(error.message)
  const mail = weeklyEmail({
    sites,
    events: (events ?? []) as AutoEvent[],
    waiting: (waiting ?? []) as unknown as SeoFix[],
    plan: plan ? { headline: plan.headline, status: plan.status, items: Array.isArray(plan.items) ? plan.items.length : 0 } : null,
    url: appUrl(),
  })
  if (!(await log(db, 'weekly_email', null, mail.subject, `weekly:${london.monday}`))) return false
  const sent = await sendAlertEmail(mail.subject, mail.lines, { footer: { label: 'Growth plan', url: `${appUrl()}/growth/plan` } })
  if (!sent) await db.from('seo_auto_events').delete().eq('dedupe_key', `weekly:${london.monday}`)
  return sent
}

/* ---------- The run ---------- */

export interface AutopilotResult {
  on: number
  merged: number
  live: number
  undone: number
  held: number
  started: number
  measured: number
  checked: number
  emailed: boolean
  /** Why it did nothing new, when its agent is paused. */
  stopped: string | null
  errors: string[]
}

const oldestFirst = (a: SeoFix, b: SeoFix) => a.report_date.localeCompare(b.report_date) || a.rank - b.rank

const emptyResult = (): AutopilotResult => ({ on: 0, merged: 0, live: 0, undone: 0, held: 0, started: 0, measured: 0, checked: 0, emailed: false, stopped: null, errors: [] })

/** One pass, recorded on the Agents pages when it did something or was queued there. */
export async function runAutopilot(now = new Date()): Promise<AutopilotResult> {
  const db = createServiceClient()
  const out = emptyResult()
  const startedAt = new Date()
  let known = false
  let runId: string | null = null
  try {
    const agent = await readAgent(db)
    known = agent.known
    out.stopped = agent.stopped
    if (!agent.stopped && agent.requestId) runId = await claimRequest(db, agent.requestId)
  } catch (err) {
    // Not knowing whether it is paused counts as paused.
    out.stopped ??= 'Could not read the SEO agent.'
    out.errors.push(`Agent: ${message(err)}`)
  }
  try {
    await pass(db, out, now)
  } catch (err) {
    out.errors.push(message(err))
  }
  // A stopped agent keeps no run log, but the cron still reports any fault.
  if (known && !out.stopped) {
    try {
      await recordPass(db, startedAt, out, runId)
    } catch (err) {
      out.errors.push(`Run log: ${message(err)}`)
    }
  }
  return out
}

async function pass(db: Db, out: AutopilotResult, now: Date): Promise<void> {
  const attempt = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (err) {
      out.errors.push(`${label}: ${message(err)}`)
    }
  }

  const { data: siteRows, error } = await db.from('seo_sites').select('id, name, domain, repo, auto_seo').order('created_at')
  if (error) throw new Error(error.message)
  const sites = (siteRows ?? []) as AutoSite[]
  const on = sites.filter((s) => s.auto_seo)
  out.on = on.length

  const load = async () => {
    const { data, error: fErr } = await db
      .from('seo_fixes')
      .select('*, site:site_id(name, domain, repo, auto_seo)')
      .or('status.in.(open,building,pr_open),auto_state.in.(merging,deploying,reverting)')
      .limit(500)
    if (fErr) throw new Error(fErr.message)
    return (data ?? []) as unknown as AutoFix[]
  }

  // 1. Finish what is already on its way, whatever the switch says now.
  for (const fix of (await load()).filter((f) => f.auto_state)) {
    const site = sites.find((s) => s.id === fix.site_id)
    if (!site) continue
    await attempt(`${site.name}, ${fix.title}`, async () => {
      if (fix.auto_state === 'merging') await recoverMerging(db, fix, now)
      else if (fix.auto_state === 'deploying') await checkLive(db, site, fix, out, now)
      else if (fix.auto_state === 'reverting') await undoOrTell(db, fix, (fix.note ?? 'it broke the page').replace(/\.$/, ''), out, now, true)
    })
  }

  // Paused on the Agents page: nothing new starts, nothing is measured or sent.
  if (out.stopped) return

  if (on.length > 0) {
    await attempt('GitHub status', async () => {
      await syncFixPrStatuses(db)
    })
    const fixes = (await load()).filter((f) => on.some((s) => s.id === f.site_id))
    const recheck: AutoFix[] = []
    // 2. Merge the next ready one on each site.
    for (const site of on) await attempt(site.name, async () => void recheck.push(...(await mergeNext(db, site, fixes, out))))
    // 3. Start the builder on what is queued.
    await attempt('Builder', () => startBuilds(db, fixes, recheck, out, now))
  }

  // 4. Once a day, after the overnight Google sync: did each change help?
  const today = now.toISOString().slice(0, 10)
  if (now.getUTCHours() >= 6) {
    await attempt('Results', async () => {
      const { data: done } = await db.from('seo_auto_events').select('id').eq('dedupe_key', `measured:${today}`).maybeSingle()
      if (done) return
      await measure(db, sites, out, now)
      await log(db, 'measured', null, `${out.measured} changes measured`, `measured:${today}`)
    })
  }

  // 5. Checks that need nobody: is it in Google yet, how many search for it,
  // does the page show the change. Each at most once a day.
  await attempt('Checks', async () => {
    const r = await runJobs(db, today, (kind, fix, detail) => log(db, kind, fix, detail))
    out.checked = r.checked
    out.errors.push(...r.errors)
  })

  // 6. Monday: the week in one email, with the plan to sign off.
  await attempt('Weekly email', async () => {
    out.emailed = await emailWeek(db, sites, now)
  })
}
