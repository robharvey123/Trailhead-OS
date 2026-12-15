'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { getSeoFixes, markSeoFixesRequested, nextFixPerSite, pickSelectedFixes, setSeoFixStatus } from '@/lib/db/seo-fixes'
import { fireFixRoutine } from '@/lib/growth/fix-routine'
import { mergeFixPr } from '@/lib/growth/fix-merge'
import { applyPrState } from '@/lib/growth/fix-pr-status'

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
    .select('id, title, status, pr_url, pr_number, site:site_id(name)')
    .eq('id', id)
    .single()
  if (error || !fix) back('error', 'That fix could not be found.')
  const row = fix as unknown as { title: string; status: string; pr_url: string | null; pr_number: number | null; site: { name: string } | null }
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
  revalidatePath('/growth/fixes')
  back('notice', `Merged PR${row.pr_number ? ` #${row.pr_number}` : ''} for ${row.site?.name ?? 'the site'}. It goes live when the site finishes deploying, usually a couple of minutes.`)
}
