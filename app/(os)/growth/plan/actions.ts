'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { londonNow } from '@/lib/growth/autopilot/schedule'
import { parsePlan, planQueueRows } from '@/lib/growth/weekly-plan'

function back(kind: 'notice' | 'error', message: string): never {
  redirect(`/growth/plan?${kind}=${encodeURIComponent(message)}`)
}

/** Rob signs off this week's plan: the strategy stands and the ticked work joins the queue. */
export async function signOffPlanAction(planId: string, form: FormData) {
  await requireAdmin()
  const supabase = await createClient()
  const { data: raw } = await supabase.from('seo_weekly_plans').select('*').eq('id', planId).single()
  if (!raw || raw.status !== 'proposed') back('error', 'That plan has already been decided.')
  const plan = parsePlan(raw)
  const ticked = form.getAll('item').map(String)
  const note = String(form.get('note') ?? '').trim().slice(0, 2000) || null

  const today = londonNow(new Date()).today
  const [{ data: sites, error: sitesErr }, { data: used, error: usedErr }] = await Promise.all([
    supabase.from('seo_sites').select('id, repo'),
    supabase.from('seo_fixes').select('site_id, rank').eq('report_date', today),
  ])
  if (sitesErr || usedErr) back('error', `Not signed off: ${(sitesErr ?? usedErr)!.message}`)
  const queue = planQueueRows(plan, ticked, sites ?? [], today, used ?? [])

  // Claimed first, so pressing twice can never queue the work twice. The
  // updated_at match also refuses a plan rewritten since the page was opened.
  const { data: claimed, error: claimErr } = await supabase
    .from('seo_weekly_plans')
    .update({
      status: 'signed_off',
      decided_at: new Date().toISOString(),
      rob_note: note,
      items: plan.items.map((i) => ({ ...i, accepted: ticked.includes(i.key) })),
    })
    .eq('id', planId)
    .eq('status', 'proposed')
    .eq('updated_at', String(form.get('version') ?? ''))
    .select('id')
  if (claimErr) back('error', `Not signed off: ${claimErr.message}`)
  if (!claimed?.length) back('error', 'This plan changed since you opened it. Read it again below, then sign it off.')

  if (queue.length > 0) {
    const { error } = await supabase.from('seo_fixes').insert(queue)
    if (error) {
      await supabase.from('seo_weekly_plans').update({ status: 'proposed', decided_at: null, items: plan.items }).eq('id', planId)
      back('error', `Not signed off, the work could not be queued: ${error.message}`)
    }
  }
  revalidatePath('/growth', 'layout')
  back('notice', `Plan signed off. ${queue.length === 0 ? 'No work was ticked, so nothing was queued.' : `${queue.length} ${queue.length === 1 ? 'fix is' : 'fixes are'} in the queue.`}`)
}

/** Rob wants it changed: nothing is queued and his note shapes the next version. */
export async function sendBackPlanAction(planId: string, form: FormData) {
  await requireAdmin()
  const note = String(form.get('note') ?? '').trim().slice(0, 2000)
  if (!note) back('error', 'Say what you want changed, then send it back.')
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('seo_weekly_plans')
    .update({ status: 'declined', decided_at: new Date().toISOString(), rob_note: note })
    .eq('id', planId)
    .eq('status', 'proposed')
    .select('id')
  if (error) back('error', `Not sent back: ${error.message}`)
  if (!data?.length) back('error', 'That plan has already been decided.')
  revalidatePath('/growth', 'layout')
  back('notice', 'Sent back with your note. Nothing from it was queued. A new version comes with the next morning’s report.')
}
