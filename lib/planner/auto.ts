// The day planner running by itself, every 15 minutes from /api/cron/day-planner:
// the morning plan and summary, replans when the calendar changes, and the
// end-of-day wrap-up. Runs with the service role for each owner/admin (seats
// can't open My day), so every query here filters by user.

import { BRAND, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { pushToUser } from '@/lib/push/server'
import { resolveNotificationSettings } from '@/lib/push/categories'
import { appOrigin } from '@/lib/site'
import { supabaseService } from '@/lib/supabase/service'
import type { createClient } from '@/lib/supabase/server'
import { londonTodayKey, weekday } from '@/lib/tasks/dates'
import {
  calendarChange,
  morningMessage,
  planTaskIds,
  replanMessage,
  tickActions,
  wrapMessage,
  wrapSummary,
  type SummaryBlock,
  type TickAction,
} from './auto-rules'
import { eventSignature, generateDayPlan, getDayPlan, loadDayEvents, loadPlannerSettings, type PlannerUser } from './service'
import { fromMinutes } from './settings'
import { syncPlanToGoogleSafe } from './gcal'
import { minutesOnDay } from './time'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export interface TickResult {
  users: number
  ran: { userId: string; actions: TickAction[] }[]
  failed: string[]
}

async function plannerUsers(db: SupabaseClient): Promise<PlannerUser[]> {
  const { data, error } = await db.from('profiles').select('id, person_id, display_name, role').in('role', ['owner', 'admin'])
  if (error) throw new Error(error.message)
  return ((data ?? []) as { id: string; person_id: string | null; display_name: string | null }[]).map((p) => ({
    userId: p.id,
    personId: p.person_id,
    displayName: p.display_name,
  }))
}

/** Stamp a column on today's plan if nobody has yet. True when this run got it. */
async function claim(db: SupabaseClient, planId: string, column: 'morning_sent_at' | 'wrap_sent_at', now: Date): Promise<boolean> {
  const { data, error } = await db.from('day_plans').update({ [column]: now.toISOString() }).eq('id', planId).is(column, null).select('id')
  if (error) throw new Error(error.message)
  return Boolean(data?.length)
}

async function sendMorningEmail(userId: string, blocks: SummaryBlock[], dateKey: string, summary: { title: string; body: string }): Promise<void> {
  if (!resend) return
  const { data } = await supabaseService.auth.admin.getUserById(userId)
  const to = data.user?.email
  if (!to) return
  const url = `${appOrigin()}/today`
  const rows = [...blocks]
    .filter((b) => b.kind !== 'lunch')
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
    .map((b) => {
      const time = `${fromMinutes(minutesOnDay(b.start_at, dateKey))} to ${fromMinutes(minutesOnDay(b.end_at, dateKey))}`
      const extra = b.items.length ? b.items.map((i) => i.title).slice(0, 6).join(', ') : b.detail
      return { time, title: b.title, extra }
    })
  const day = new Date(`${dateKey}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.5;max-width:600px">
<p style="margin:0 0 4px;font-weight:600;color:${BRAND.body}">${escapeHtml(day)}</p>
<p style="margin:0 0 16px;color:${BRAND.body}">${escapeHtml(summary.body)}</p>
<table style="border-collapse:collapse;width:100%">${rows
    .map(
      (r) => `<tr><td style="padding:6px 12px 6px 0;vertical-align:top;white-space:nowrap;color:${BRAND.body};font-variant-numeric:tabular-nums">${escapeHtml(r.time)}</td><td style="padding:6px 0;vertical-align:top;color:${BRAND.body}"><b>${escapeHtml(r.title)}</b>${r.extra ? `<br><span style="font-size:13px;opacity:.75">${escapeHtml(r.extra)}</span>` : ''}</td></tr>`
    )
    .join('')}</table>
<p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="color:${BRAND.blueInk}">Open My day</a> to move things around.</p>
</div>`
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    subject: `My day: ${day}`,
    html,
    text: [summary.body, '', ...rows.map((r) => `${r.time}  ${r.title}${r.extra ? ` (${r.extra})` : ''}`), '', url].join('\n'),
  })
  if (error) console.error('[day-planner] morning email failed', error)
}

async function openTaskIds(db: SupabaseClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { data, error } = await db.from('engagement_tasks').select('id').in('id', ids).in('status', ['backlog', 'in_progress', 'review'])
  if (error) throw new Error(error.message)
  return new Set((data ?? []).map((r) => r.id as string))
}

async function tickUser(db: SupabaseClient, user: PlannerUser, now: Date): Promise<TickAction[]> {
  const dateKey = londonTodayKey(now)
  const nowMinute = minutesOnDay(now.toISOString(), dateKey)
  const settings = await loadPlannerSettings(db, user.userId)
  if (!settings.autoPlan && !settings.autoReplan && !settings.wrapUp) return []

  const view = await getDayPlan(db, user.userId, dateKey)
  if (view.needsSql) return []
  const events = await loadDayEvents(db, user.userId, dateKey)
  const signature = eventSignature(events)
  const actions = tickActions({
    nowMinute,
    isWorkDay: settings.workDays.includes(weekday(dateKey)),
    settings,
    plan: view.plan,
    signature,
  })

  for (const action of actions) {
    if (action === 'morning') {
      // Keep a plan made the night before unless the calendar has moved since.
      let planId = view.plan?.id ?? null
      if (!view.plan || (view.plan.event_signature ?? '') !== signature) {
        planId = (await generateDayPlan(db, user, dateKey, now)).planId
      }
      await syncPlanToGoogleSafe(user.userId, dateKey)
      if (!planId || !(await claim(db, planId, 'morning_sent_at', now))) continue
      const fresh = await getDayPlan(db, user.userId, dateKey)
      const blocks = fresh.blocks as SummaryBlock[]
      const summary = morningMessage(blocks, fresh.plan?.overflow?.length ?? 0, dateKey)
      const { data: profile } = await db.from('profiles').select('notification_settings').eq('id', user.userId).maybeSingle()
      await Promise.allSettled([
        pushToUser(user.userId, { ...summary, url: '/today', tag: `day-plan:${dateKey}`, category: 'push_day_plan' }),
        resolveNotificationSettings(profile?.notification_settings).email_day_plan ? sendMorningEmail(user.userId, blocks, dateKey, summary) : Promise.resolve(),
      ])
    }

    if (action === 'replan' && view.plan) {
      const res = await generateDayPlan(db, user, dateKey, now)
      await syncPlanToGoogleSafe(user.userId, dateKey)
      await db.from('day_plans').update({ auto_replans: (view.plan.auto_replans ?? 0) + 1 }).eq('id', res.planId)
      const change = calendarChange(res.previousSignature, res.events, now, dateKey)
      // Only tell you about changes still ahead, and only once the morning plan is out.
      if (change && view.plan.morning_sent_at) {
        await pushToUser(user.userId, { ...replanMessage(change), url: '/today', tag: `day-plan:${dateKey}`, category: 'push_day_plan' })
      }
    }

    if (action === 'wrap' && view.plan) {
      if (!(await claim(db, view.plan.id, 'wrap_sent_at', now))) continue
      const blocks = view.blocks as SummaryBlock[]
      const summary = wrapSummary(blocks, await openTaskIds(db, planTaskIds(blocks)))
      const message = wrapMessage(summary)
      if (message) {
        await pushToUser(user.userId, { ...message, url: '/today?wrap=1', tag: `day-wrap:${dateKey}`, category: 'push_day_plan' })
      }
    }
  }
  return actions
}

/** One pass over every owner/admin. A failure for one user never stops the others. */
export async function runPlannerTick(now: Date = new Date()): Promise<TickResult> {
  const db = supabaseService as unknown as SupabaseClient
  const users = await plannerUsers(db)
  const result: TickResult = { users: users.length, ran: [], failed: [] }
  for (const user of users) {
    try {
      const actions = await tickUser(db, user, now)
      if (actions.length) result.ran.push({ userId: user.userId, actions })
    } catch (err) {
      console.error('[day-planner] tick failed', user.userId, err)
      result.failed.push(user.userId)
    }
  }
  return result
}

