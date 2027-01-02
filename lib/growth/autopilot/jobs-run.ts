import { google } from 'googleapis'
import { createServiceClient } from '@/lib/supabase/service'
import { dataForSeoConfigured } from '@/lib/growth/dataforseo'
import { apiBudgetExhausted, recordApiSpend } from '@/lib/growth/enrich'
import { gscClientForProperty, loadGscAccess } from '@/lib/growth/gsc'
import { keywordOverview, labsTaskCost } from '@/lib/growth/labs'
import type { SeoSite } from '@/lib/types'
import { failedStep, indexStep, pageShowsStep, parseJob, volumesNote, type AutoJob, type JobStep } from './jobs'
import { fetchLivePage } from './live-page'
import { judgeLive } from './rules'

/**
 * Works through the checks in jobs.ts, once a day each, from runAutopilot.
 * They only read (Google, DataForSEO, the live page), so they run for every
 * site, whatever its automatic SEO switch says.
 */

type Db = ReturnType<typeof createServiceClient>

export interface JobFix {
  id: string
  site_id: string
  title: string
  auto_job: unknown
}

/** The exact host Google lists the site under, which can differ from the one saved (www or not). */
async function googleHost(db: Db, site: SeoSite): Promise<string> {
  const { data, error } = await db.from('seo_gsc_query_page').select('page').eq('site_id', site.id).order('date', { ascending: false }).order('impressions', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.page ? new URL(data.page).host : site.domain
}

type GscContext = Awaited<ReturnType<typeof loadGscAccess>>

async function indexedNow(site: SeoSite, paths: string[], host: string, ctx: GscContext): Promise<string[]> {
  if (!site.gsc_property) throw new Error('the site has no Search Console property set')
  const auth = await gscClientForProperty(site.gsc_property, ctx)
  const api = google.searchconsole({ version: 'v1', auth })
  const found: string[] = []
  for (const path of paths) {
    const { data } = await api.urlInspection.index.inspect({ requestBody: { inspectionUrl: `https://${host}${path}`, siteUrl: site.gsc_property, languageCode: 'en-GB' } })
    // PASS is Google's "URL is on Google".
    if (data.inspectionResult?.indexStatusResult?.verdict === 'PASS') found.push(path)
  }
  return found
}

async function lookUpVolumes(db: Db, site: SeoSite, keywords: string[]): Promise<string> {
  if (!dataForSeoConfigured()) throw new Error('DataForSEO is not connected')
  if (await apiBudgetExhausted(db, site)) throw new Error('the site has used its monthly research budget')
  const found = await keywordOverview(keywords)
  const cost = labsTaskCost(found.length)
  await recordApiSpend(site.id, cost)
  return volumesNote(keywords, found)
}

async function step(db: Db, site: SeoSite, fix: JobFix, job: AutoJob, today: string, gsc: () => Promise<GscContext>): Promise<JobStep> {
  if (job.kind === 'volumes') return { done: true, note: await lookUpVolumes(db, site, job.keywords) }
  if (job.kind === 'index') {
    const host = await googleHost(db, site)
    const found = await indexedNow(site, job.paths.filter((p) => !job.indexed.includes(p)), host, await gsc())
    return indexStep({ ...job, host }, found, today)
  }
  const missing: string[] = []
  const unreadable: string[] = []
  for (const p of job.pages) {
    const page = await fetchLivePage(site.domain, p.path, `${fix.id.slice(0, 8)}-${today}`)
    const verdict = judgeLive(page, page, p.expect)
    if (verdict.result === 'unreachable') unreadable.push(`${p.path}, ${verdict.why}`)
    else if (verdict.result !== 'ok') missing.push(`${p.path}, ${verdict.why}`)
  }
  return pageShowsStep(job, missing, unreadable, today)
}

/** Runs every job not yet checked today. Returns what could not be checked, for the cron record. */
export async function runJobs(
  db: Db,
  today: string,
  log: (kind: string, fix: JobFix, detail: string) => Promise<unknown>
): Promise<{ checked: number; errors: string[] }> {
  const { data, error } = await db.from('seo_fixes').select('id, site_id, title, auto_job').eq('status', 'needs_rob').not('auto_job', 'is', null).order('created_at').limit(100)
  if (error) throw new Error(error.message)
  const due = ((data ?? []) as JobFix[]).flatMap((fix) => {
    const job = parseJob(fix.auto_job)
    return job && !job.stuck && job.checked !== today ? [{ fix, job }] : []
  })
  if (due.length === 0) return { checked: 0, errors: [] }
  const { data: sites, error: sErr } = await db.from('seo_sites').select('*').in('id', [...new Set(due.map((d) => d.fix.site_id))])
  if (sErr) throw new Error(sErr.message)
  let access: Promise<GscContext> | null = null
  const gsc = () => (access ??= loadGscAccess())

  const errors: string[] = []
  for (const { fix, job } of due) {
    const site = ((sites ?? []) as SeoSite[]).find((s) => s.id === fix.site_id)
    if (!site) continue
    try {
      let next: JobStep
      try {
        next = await step(db, site, fix, job, today, gsc)
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        errors.push(`${site.name}, ${fix.title}: ${why}`)
        next = failedStep(job, why, today)
      }
      const patch = next.done ? { status: 'merged', note: next.note, hold_reason: null, auto_job: { ...job, checked: today } } : { auto_job: next.job, hold_reason: next.hold }
      // Only if it is still waiting: Rob may have ticked it off meanwhile.
      const { error: uErr } = await db.from('seo_fixes').update(patch).eq('id', fix.id).eq('status', 'needs_rob')
      if (uErr) throw new Error(uErr.message)
      if (next.done) await log('checked', fix, `${fix.title}: ${next.note}`)
      else if (next.hold) await log('held', fix, `${fix.title}: ${next.hold}`)
    } catch (err) {
      errors.push(`${site.name}, ${fix.title}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { checked: due.length, errors }
}
