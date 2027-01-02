/**
 * Checks Trailhead OS does by itself, so they never sit in Your review:
 * whether pages are in Google yet, how many people search for a phrase, and
 * whether a live page shows a change. Stored on seo_fixes.auto_job. Pure and
 * unit tested; jobs-run.ts does the reading and saving.
 */

interface JobState {
  /** The day the wait started. */
  since?: string
  /** The last day it was checked. */
  checked?: string
  /** Given back to Rob. Until then the fix is not waiting on him. */
  stuck?: true
}
export interface IndexJob extends JobState {
  kind: 'index'
  paths: string[]
  /** The ones Google already lists. */
  indexed: string[]
  /** The exact host Google lists the site under. */
  host?: string
}
export interface VolumesJob extends JobState {
  kind: 'volumes'
  keywords: string[]
}
export interface PageShowsJob extends JobState {
  kind: 'page_shows'
  pages: Array<{ path: string; expect: string[] }>
  /** Daily checks in a row that did not show it. */
  misses: number
}
export type AutoJob = IndexJob | VolumesJob | PageShowsJob

/** How long a job may go without an answer before it goes to Rob. */
export const JOB_DAYS = 14
/** A change must be missing on this many daily checks before Rob hears about it. */
const MISSES = 2

const isPath = (v: unknown): v is string => typeof v === 'string' && /^\/(?![/\\])[^\s\\?#]*$/.test(v)
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()) : [])

/** Null for anything that is not a job in full, so a badly written one goes to Rob rather than being lost. */
export function parseJob(raw: unknown): AutoJob | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const state: JobState = {
    ...(isDay(r.since) ? { since: r.since } : {}),
    ...(isDay(r.checked) ? { checked: r.checked } : {}),
    ...(r.stuck === true ? { stuck: true as const } : {}),
  }
  if (r.kind === 'index') {
    const paths = [...new Set(strings(r.paths))]
    if (paths.length === 0 || paths.length > 50 || !paths.every(isPath)) return null
    return { ...state, kind: 'index', paths, indexed: strings(r.indexed).filter((p) => paths.includes(p)), ...(typeof r.host === 'string' && /^[a-z0-9.-]+$/i.test(r.host) ? { host: r.host } : {}) }
  }
  if (r.kind === 'volumes') {
    const keywords = [...new Set(strings(r.keywords).map((k) => k.toLowerCase()))]
    return keywords.length > 0 && keywords.length <= 100 ? { ...state, kind: 'volumes', keywords } : null
  }
  if (r.kind === 'page_shows') {
    const pages = (Array.isArray(r.pages) ? r.pages : []).map((p: unknown) => {
      const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
      return { path: o.path, expect: strings(o.expect) }
    })
    if (pages.length === 0 || pages.length > 20 || !pages.every((p): p is { path: string; expect: string[] } => isPath(p.path) && p.expect.length > 0)) return null
    return { ...state, kind: 'page_shows', pages, misses: typeof r.misses === 'number' ? r.misses : 0 }
  }
  return null
}

/** True while Trailhead OS is still working on it, so it is not waiting on Rob. */
export function jobRunning(raw: unknown): boolean {
  const job = parseJob(raw)
  return job !== null && !job.stuck
}

export type JobStep =
  | { done: true; note: string }
  | { done: false; job: AutoJob; hold: string | null }

const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)
const late = (job: AutoJob, today: string) => job.since !== undefined && daysBetween(job.since, today) >= JOB_DAYS

/** After asking Google about each page still waiting. `found` holds the ones it lists now. */
export function indexStep(job: IndexJob, found: string[], today: string): JobStep {
  const indexed = job.paths.filter((p) => job.indexed.includes(p) || found.includes(p))
  const missing = job.paths.filter((p) => !indexed.includes(p))
  if (missing.length === 0) return { done: true, note: `Checked with Google: ${list(job.paths)} ${job.paths.length === 1 ? 'is' : 'are'} in its index.` }
  const next: IndexJob = { ...job, indexed, since: job.since ?? today, checked: today }
  if (!late(next, today)) return { done: false, job: next, hold: null }
  return { done: false, job: { ...next, stuck: true }, hold: `Google has not listed ${list(missing)} after two weeks.` }
}

/** After reading each page. `missing` says what is not there, `unreadable` what could not be checked. */
export function pageShowsStep(job: PageShowsJob, missing: string[], unreadable: string[], today: string): JobStep {
  if (missing.length === 0 && unreadable.length === 0) return { done: true, note: `Checked on the live site: the change shows on ${list(job.pages.map((p) => p.path))}.` }
  const misses = missing.length ? job.misses + 1 : job.misses
  const next: PageShowsJob = { ...job, misses, since: job.since ?? today, checked: today }
  if (misses >= MISSES && missing.length) return { done: false, job: { ...next, stuck: true }, hold: `Not on the live site: ${missing.join('; ')}.` }
  if (late(next, today)) return { done: false, job: { ...next, stuck: true }, hold: `It could not be checked for two weeks: ${[...missing, ...unreadable].join('; ')}.` }
  return { done: false, job: next, hold: null }
}

export function volumesNote(keywords: string[], found: Array<{ keyword: string; search_volume: number | null }>): string {
  const by = new Map(found.map((f) => [f.keyword.toLowerCase(), f.search_volume]))
  const known = keywords.filter((k) => by.get(k) != null).sort((a, b) => by.get(b)! - by.get(a)!)
  const none = keywords.filter((k) => by.get(k) == null)
  return [
    known.length ? `UK searches a month: ${known.map((k) => `${k} ${by.get(k)!.toLocaleString('en-GB')}`).join(', ')}.` : '',
    none.length ? `Too few to measure: ${none.join(', ')}.` : '',
  ].filter(Boolean).join(' ')
}

/** A job that could not run today (Google or DataForSEO refused): keep trying, then tell Rob. */
export function failedStep(job: AutoJob, why: string, today: string): JobStep {
  const next = { ...job, since: job.since ?? today, checked: today }
  return late(next, today) ? { done: false, job: { ...next, stuck: true }, hold: `It could not be checked for two weeks: ${why}` } : { done: false, job: next, hold: null }
}

/** What a running job is waiting for, in a few words. */
export function jobProgress(raw: unknown): string {
  const job = parseJob(raw)
  if (!job) return ''
  if (job.kind === 'index') return `${job.indexed.length} of ${job.paths.length} in Google so far`
  if (job.kind === 'volumes') return 'Looking up search volumes'
  return 'Checking the live page'
}

/** Pages Google still does not list, or [] when this is not an indexing job. */
export function notIndexed(raw: unknown): string[] {
  const job = parseJob(raw)
  return job?.kind === 'index' ? job.paths.filter((p) => !job.indexed.includes(p)) : []
}

/**
 * The same search worded another way: "cricket club management software" and
 * "cricket club management system" want one page, not two.
 */
export function searchKey(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(the|a|an|for|in|of|to|and|uk|best)$/.test(w))
    .map((w) => (/^(software|systems?|apps?|platforms?|tools?|programs?)$/.test(w) ? 'software' : w.replace(/([^s])s$/, '$1')))
    .sort()
    .join(' ')
}

/** The search a "New page for ..." fix is about, as a key, or null for any other fix. */
export function newPageKey(title: string): string | null {
  const m = title.match(/^(?:new )?page for\s+"(.+)"$/i)
  return m ? searchKey(m[1]) : null
}
