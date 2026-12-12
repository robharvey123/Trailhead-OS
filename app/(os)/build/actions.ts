'use server'

import { revalidatePath } from 'next/cache'
import vercelConfig from '@/vercel.json'
import { isKnownJob, parseServiceForm } from '@/lib/build/core'
import { requireOwnerAction } from '@/lib/build/guard'
import { vercelPost, vercelProjectId } from '@/lib/build/stack'
import { appUrl } from '@/lib/monitoring/alert'
import { createAdminClient } from '@/lib/supabase/admin'

export type BuildActionResult = { ok: boolean; message: string }

const DEPLOYMENT_ID = /^dpl_[A-Za-z0-9]+$/
const projectName = () => process.env.VERCEL_PROJECT_NAME || 'trailhead-os'

/** Every control leaves a row in build_actions. Logging never blocks the action. */
async function log(userId: string, action: string, target: string | null, result: BuildActionResult, detail: Record<string, unknown> = {}) {
  try {
    await createAdminClient().from('build_actions').insert({ created_by: userId, action, target, ok: result.ok, message: result.message, detail })
  } catch (err) {
    console.error('[build] audit log failed', err)
  }
  revalidatePath('/build')
  return result
}

/** Rebuild the live production deployment from the same commit (picks up new env vars). */
export async function redeployAction(deploymentId: string): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  if (!DEPLOYMENT_ID.test(deploymentId)) return { ok: false, message: 'Unknown deployment.' }
  const error = await vercelPost('/v13/deployments', { name: projectName(), deploymentId, target: 'production' })
  return log(profile!.id, 'redeploy', deploymentId, error ? { ok: false, message: error } : { ok: true, message: 'Redeploy started. It goes live in about three minutes if the build passes.' })
}

/** Point production back at an older build. Vercel then holds new pushes until something is promoted. */
export async function rollbackAction(deploymentId: string): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  if (!DEPLOYMENT_ID.test(deploymentId)) return { ok: false, message: 'Unknown deployment.' }
  const error = await vercelPost(`/v9/projects/${vercelProjectId()}/rollback/${deploymentId}`)
  return log(
    profile!.id,
    'rollback',
    deploymentId,
    error ? { ok: false, message: error } : { ok: true, message: 'Rolled back. New pushes to main will not go live until you press Promote latest.' }
  )
}

/** Make a ready production build live (undoes a rollback). */
export async function promoteAction(deploymentId: string): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  if (!DEPLOYMENT_ID.test(deploymentId)) return { ok: false, message: 'Unknown deployment.' }
  const error = await vercelPost(`/v10/projects/${vercelProjectId()}/promote/${deploymentId}`)
  return log(profile!.id, 'promote', deploymentId, error ? { ok: false, message: error } : { ok: true, message: 'Promoted. That build is now live and new pushes deploy as normal.' })
}

/** Pause or resume a scheduled job. Takes effect on its next run, no redeploy. */
export async function setCronPausedAction(job: string, paused: boolean): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  if (!isKnownJob(job, vercelConfig.crons)) return { ok: false, message: 'Unknown job.' }
  const { error } = await createAdminClient()
    .from('cron_runs')
    .upsert({ job, paused_at: paused ? new Date().toISOString() : null }, { onConflict: 'job' })
  const result: BuildActionResult = error
    ? { ok: false, message: /paused_at/.test(error.message) ? 'Run the build controls SQL first (supabase/migrations/20261212100000_build_controls.sql).' : error.message }
    : { ok: true, message: paused ? `${job} paused. It skips every run until you resume it.` : `${job} resumed. It runs on its next schedule.` }
  return log(profile!.id, paused ? 'pause_cron' : 'resume_cron', job, result)
}

/** Run a scheduled job now, as Vercel would. Waits up to 25 seconds for it to finish. */
export async function runCronAction(job: string): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  if (!isKnownJob(job, vercelConfig.crons)) return { ok: false, message: 'Unknown job.' }
  const secret = process.env.CRON_SECRET
  if (!secret) return { ok: false, message: 'CRON_SECRET is not set.' }
  let result: BuildActionResult
  try {
    const res = await fetch(`${appUrl()}/api/cron/${job}`, {
      headers: { Authorization: `Bearer ${secret}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    })
    const body = (await res.json().catch(() => null)) as { skipped?: string; error?: string } | null
    if (body?.skipped === 'paused') result = { ok: false, message: `${job} is paused. Resume it first.` }
    else if (res.ok) result = { ok: true, message: `${job} ran.` }
    else result = { ok: false, message: `${job} failed: ${body?.error ?? `HTTP ${res.status}`}` }
  } catch (err) {
    result =
      err instanceof Error && err.name === 'TimeoutError'
        ? { ok: true, message: `${job} is still running. Its result shows here when it finishes.` }
        : { ok: false, message: `Could not start ${job}: ${err instanceof Error ? err.message : String(err)}` }
  }
  return log(profile!.id, 'run_cron', job, result)
}

/** Add or update a row in the running-costs register. */
export async function saveServiceAction(formData: FormData): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  const input = Object.fromEntries(['name', 'category', 'plan', 'monthly_cost', 'currency', 'billing_url', 'renews_on', 'notes'].map((k) => [k, formData.get(k)?.toString() ?? null]))
  const parsed = parseServiceForm(input)
  if ('error' in parsed) return { ok: false, message: parsed.error }
  const id = formData.get('id')?.toString() || null
  const db = createAdminClient()
  const { error } = id
    ? await db.from('stack_services').update({ ...parsed.row, updated_at: new Date().toISOString() }).eq('id', id)
    : await db.from('stack_services').insert({ ...parsed.row, sort_order: 100 })
  if (error) return { ok: false, message: error.message }
  return log(profile!.id, id ? 'update_service' : 'add_service', parsed.row.name, { ok: true, message: `${parsed.row.name} saved.` })
}

export async function deleteServiceAction(id: string): Promise<BuildActionResult> {
  const { profile } = await requireOwnerAction()
  const db = createAdminClient()
  const { data, error } = await db.from('stack_services').delete().eq('id', id).select('name').maybeSingle()
  if (error) return { ok: false, message: error.message }
  return log(profile!.id, 'delete_service', data?.name ?? id, { ok: true, message: `${data?.name ?? 'Service'} removed.` })
}
