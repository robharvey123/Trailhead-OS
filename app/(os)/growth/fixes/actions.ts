'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { getSeoFixes, markSeoFixesRequested, nextFixPerSite, pickSelectedFixes, setSeoFixStatus } from '@/lib/db/seo-fixes'
import { fireFixRoutine } from '@/lib/growth/fix-routine'
import { mergeFixPr } from '@/lib/growth/fix-merge'
import { applyPrState } from '@/lib/growth/fix-pr-status'
import { parseJob } from '@/lib/growth/autopilot/jobs'
import { publishBlogChange, type AutoFix } from '@/lib/growth/autopilot/run'
import { createServiceClient } from '@/lib/supabase/service'

function back(kind: 'notice' | 'error', message: string): never {
  redirect(`/growth/fixes?${kind}=${encodeURIComponent(message)}`)
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function skipSeoFixAction(id: string) {
  await requireAdmin()
  await setSeoFixStatus(await createClient(), id, 'skipped')
  revalidatePath('/growth/fixes')
}

/** A manual (needs you) fix that Rob has done himself. */
export async function markSeoFixDoneAction(id: string) {
  await requireAdmin()
  await setSeoFixStatus(await createClient(), id, 'merged')
  revalidatePath('/growth/fixes')
}

/** Rob asked Google to index the pages on the list: wait another two weeks for all of them. */
export async function askedGoogleAction() {
  await requireAdmin()
  const supabase = await createClient()
  const { data, error } = await supabase.from('seo_fixes').select('id, auto_job').eq('status', 'needs_rob').not('auto_job', 'is', null)
  if (error) back('error', error.message)
  const today = new Date().toISOString().slice(0, 10)
  for (const row of data ?? []) {
    const job = parseJob(row.auto_job)
    if (job?.kind !== 'index' || !job.stuck) continue
    const { error: uErr } = await supabase.from('seo_fixes').update({ auto_job: { kind: job.kind, paths: job.paths, indexed: job.indexed, host: job.host, since: today }, hold_reason: null }).eq('id', row.id)
    if (uErr) back('error', uErr.message)
  }
  revalidatePath('/growth/fixes')
  back('notice', 'Noted. Trailhead OS checks those pages with Google every day and closes them once they are listed.')
}

export async function reopenSeoFixAction(id: string) {
  await requireAdmin()
  await setSeoFixStatus(await createClient(), id, 'open')
  revalidatePath('/growth/fixes')
}

async function startBuild(ids: string[], label: string) {
  const supabase = await createClient()
  let sessionUrl: string | null = null
  try {
    ;({ sessionUrl } = await fireFixRoutine(ids))
  } catch (err) {
    back('error', messageOf(err))
  }
  await markSeoFixesRequested(supabase, ids, sessionUrl)
  revalidatePath('/growth/fixes')
  back('notice', `${label} Claude Code has started. PRs appear here in about 10 to 20 minutes.`)
}

/** Build one queued fix now, without waiting for the 08:52 run. */
export async function buildSeoFixNowAction(id: string) {
  await requireAdmin()
  const fixes = await getSeoFixes(await createClient())
  const fix = fixes.find((f) => f.id === id)
  if (!fix || fix.status !== 'open') back('error', 'That fix is not queued any more.')
  if (!fix.site?.repo) back('error', `${fix.site?.name ?? 'This site'} has no repo set, so it can't be built.`)
  await startBuild([fix.id], `Building "${fix.title}".`)
}

/** Build the next queued fix for every site that has nothing open, in one run. */
export async function buildAllQueuedAction() {
  await requireAdmin()
  const picks = nextFixPerSite(await getSeoFixes(await createClient()))
  if (picks.length === 0) back('error', 'Nothing to build: every site already has a fix PR open, or nothing is queued.')
  await startBuild(
    picks.map((f) => f.id),
    `Building ${picks.length} fix${picks.length === 1 ? '' : 'es'} (one per site).`
  )
}

/** Build every ticked fix in one run, one PR per fix, several per site if Rob ticked them. */
export async function buildSelectedFixesAction(formData: FormData) {
  await requireAdmin()
  const ids = [...new Set(formData.getAll('ids').map(String).filter(Boolean))]
  if (ids.length === 0) back('error', 'Tick at least one fix first.')
  const { build, skipped } = pickSelectedFixes(await getSeoFixes(await createClient()), ids)
  if (build.length === 0) back('error', `Nothing to build: ${skipped.map((s) => `"${s.title}" ${s.reason}`).join('; ')}.`)
  const skippedNote = skipped.length
    ? ` Left out ${skipped.length}: ${skipped.map((s) => `"${s.title}" ${s.reason}`).join('; ')}.`
    : ''
  await startBuild(
    build.map((f) => f.id),
    `Building ${build.length} fix${build.length === 1 ? '' : 'es'}, one PR each.${skippedNote}`
  )
}

/**
 * Rob pressed Merge on a fix PR and confirmed it. Squash-merges it on GitHub
 * (only if its head is still the commit he saw) and marks the fix merged. The
 * webhook and Realtime would catch the merge too; this just saves the wait.
 */
export async function mergeSeoFixAction(id: string, formData: FormData) {
  await requireAdmin()
  const supabase = await createClient()
  const { data: fix, error } = await supabase
    .from('seo_fixes')
    .select('id, title, status, pr_url, pr_number, site:site_id(name, auto_seo)')
    .eq('id', id)
    .single()
  if (error || !fix) back('error', 'That fix could not be found.')
  const row = fix as unknown as { title: string; status: string; pr_url: string | null; pr_number: number | null; site: { name: string; auto_seo: boolean } | null }
  if (row.status !== 'pr_open' || !row.pr_url) back('error', 'That fix is not waiting as a PR any more.')
  const sha = String(formData.get('sha') ?? '') || null
  let result: Awaited<ReturnType<typeof mergeFixPr>>
  try {
    result = await mergeFixPr(row.pr_url as string, sha, row.title)
  } catch (err) {
    back('error', `Could not reach GitHub: ${messageOf(err)}`)
  }
  if (!result.ok) back('error', result.message)
  await applyPrState(supabase, { html_url: row.pr_url as string, state: 'closed', merged: true })
  // With automatic SEO on, the next run checks the live page for this merge too.
  await supabase
    .from('seo_fixes')
    .update({ hold_reason: null, ...(row.site?.auto_seo ? { auto_state: 'deploying', merge_sha: result.mergeSha, merged_at: new Date().toISOString() } : {}) })
    .eq('id', id)
  revalidatePath('/growth/fixes')
  back('notice', `Merged PR${row.pr_number ? ` #${row.pr_number}` : ''} for ${row.site?.name ?? 'the site'}. It goes live when the site finishes deploying, usually a couple of minutes.`)
}

/** Publish a held blog edit on trailheadholdings.uk, after Rob has read it. */
export async function publishBlogFixAction(id: string) {
  await requireAdmin()
  const { data: fix } = await (await createClient()).from('seo_fixes').select('*, site:site_id(name, domain, repo, auto_seo)').eq('id', id).single()
  if (!fix || fix.status !== 'pr_open' || !fix.content_change) back('error', 'That blog edit is not waiting any more.')
  let result: Awaited<ReturnType<typeof publishBlogChange>>
  try {
    result = await publishBlogChange(createServiceClient(), fix as unknown as AutoFix, false)
  } catch (err) {
    back('error', `Not published: ${messageOf(err)}`)
  }
  if (!result.ok) back('error', `Not published. ${result.why}`)
  revalidatePath('/growth/fixes')
  back('notice', `Published "${fix.title}". The live page is checked within 10 minutes.`)
}

/** The automatic SEO switch for one site. */
export async function setAutoSeoAction(siteId: string, on: boolean, returnTo: string) {
  await requireAdmin()
  const supabase = await createClient()
  const path = /^\/growth(\/[\w-]+)*$/.test(returnTo) ? returnTo : '/growth/fixes'
  const { data, error } = await supabase
    .from('seo_sites')
    .update({ auto_seo: on, auto_seo_changed_at: new Date().toISOString() })
    .eq('id', siteId)
    .select('name, repo')
    .single()
  if (error || !data) redirect(`${path}?error=${encodeURIComponent(`The switch was not changed: ${error?.message ?? 'site not found'}`)}`)
  await supabase.from('seo_auto_events').insert({ site_id: siteId, kind: on ? 'switched_on' : 'switched_off', detail: data.name })
  revalidatePath('/growth', 'layout')
  const note = on
    ? `Automatic SEO is on for ${data.name}. Queued fixes start building within 10 minutes.${data.repo ? '' : ' It has no repo set yet, so nothing can be built.'}`
    : `Automatic SEO is off for ${data.name}. Nothing new is built or goes live there unless you press a button. A change already going live is still checked.`
  redirect(`${path}?notice=${encodeURIComponent(note)}`)
}
