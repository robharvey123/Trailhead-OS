'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { getSeoFixes, markSeoFixesRequested, nextFixPerSite, setSeoFixStatus } from '@/lib/db/seo-fixes'
import { fireFixRoutine } from '@/lib/growth/fix-routine'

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
  const busy = fixes.some((f) => f.site_id === fix.site_id && (f.status === 'building' || f.status === 'pr_open'))
  if (busy) back('error', `${fix.site.name} already has a fix PR open. Merge or close it first.`)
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
