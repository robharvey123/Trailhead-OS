// Loads a day's inputs for the planner engine, runs it and stores the result.
// Server only: it reads the calendar, the task list, retainer hours and the
// sales queue through the signed-in user's Supabase client, so RLS applies.

import type { createClient } from '@/lib/supabase/server'
import { dayBounds, minutesOnDay, minutesToIso } from './time'
import { addDays, londonTodayKey } from '@/lib/tasks/dates'
import { FOLLOW_UP_LABEL } from '@/lib/tasks/reminders'
import { listEngagements, currentPeriodHoursByEngagement } from '@/lib/db/engagements'
import { currentBillingPeriod } from '@/lib/engagements/periods'
import type { EngagementTaskPriority, EngagementTaskStatus } from '@/lib/types'
import {
  planDay,
  type EngineOutput,
  type OverflowItem,
  type PlanEngagement,
  type PlanEvent,
  type PlanItem,
  type PlannedBlock,
  type PlanStats,
  type PlanTask,
  type SalesInputs,
  type BlockKind,
} from './engine'
import { resolvePlannerSettings, type PlannerSettings } from './settings'
import { taskIsLive } from './live'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export interface DayPlanBlockRow {
  id: string
  plan_id: string
  start_at: string
  end_at: string
  kind: BlockKind
  title: string
  detail: string | null
  items: PlanItem[]
  task_id: string | null
  event_id: string | null
  engagement_id: string | null
  locked: boolean
  status: 'planned' | 'done'
  /** Time logged from this block at wrap-up (after the phase 2 SQL). */
  time_entry_id?: string | null
}

export interface DayPlanRow {
  id: string
  plan_date: string
  generated_at: string
  warnings: string[]
  overflow: OverflowItem[]
  stats: Partial<PlanStats> & { allDay?: { id: string; title: string }[] }
  event_signature: string | null
  morning_sent_at?: string | null
  wrap_sent_at?: string | null
  auto_replans?: number
}

export interface DayPlanView {
  plan: DayPlanRow | null
  blocks: DayPlanBlockRow[]
  /** True before the day planner SQL has been run. */
  needsSql: boolean
}

export interface PlannerUser {
  userId: string
  personId: string | null
  displayName: string | null
}

// '*' so columns added by later SQL come through, and nothing breaks before it is run.
const BLOCK_SELECT = '*'
const PLAN_SELECT = '*'

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703' || /does not exist|schema cache/i.test(error.message ?? '')
}


// ── Settings ─────────────────────────────────────────────────────────────────

export async function loadPlannerSettings(supabase: SupabaseClient, userId: string): Promise<PlannerSettings> {
  const { data, error } = await supabase.from('planner_settings').select('settings').eq('user_id', userId).maybeSingle()
  if (error) return resolvePlannerSettings(null)
  return resolvePlannerSettings(data?.settings)
}

// ── Inputs ───────────────────────────────────────────────────────────────────

export type EventRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  all_day: boolean | null
  contact_id: string | null
  engagement_id: string | null
  meet_link: string | null
  location: string | null
}

export async function loadDayEvents(supabase: SupabaseClient, userId: string, dateKey: string): Promise<EventRow[]> {
  const { start, end } = dayBounds(dateKey)
  const { data, error } = await supabase
    .from('calendar_events')
    .select('id, title, start_at, end_at, all_day, contact_id, engagement_id, meet_link, location')
    .eq('user_id', userId)
    .lt('start_at', end)
    .gt('end_at', start)
    .order('start_at', { ascending: true })
  if (error) throw new Error(error.message || 'Could not load the calendar')
  // The same meeting can come in from two feeds; keep one.
  const seen = new Set<string>()
  return ((data ?? []) as EventRow[]).filter((e) => {
    const k = `${e.title.trim().toLowerCase()}|${e.start_at}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** "id|start|end" of every timed event, to tell when the calendar moved since the plan. */
export function eventSignature(events: EventRow[]): string {
  return events
    .filter((e) => !e.all_day)
    .map((e) => `${e.id}|${new Date(e.start_at).getTime()}|${new Date(e.end_at).getTime()}`)
    .sort()
    .join(',')
}

function toPlanEvent(e: EventRow, dateKey: string): PlanEvent {
  return {
    id: e.id,
    title: e.title || 'Busy',
    start: minutesOnDay(e.start_at, dateKey),
    end: minutesOnDay(e.end_at, dateKey),
    allDay: Boolean(e.all_day),
    external: Boolean(e.contact_id || e.engagement_id || e.meet_link),
  }
}

type Rel<T> = T | T[] | null
const one = <T,>(v: Rel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v)

type TaskRow = {
  id: string
  title: string
  priority: EngagementTaskPriority
  status: EngagementTaskStatus
  due_date: string | null
  estimate_minutes: number | null
  engagement_id: string | null
  assignee_person_id: string | null
  labels: string[] | null
  remind_at: string | null
  contact_id: string | null
  account_id: string | null
  engagement: Rel<{ id: string; name: string; status: string | null }>
  project: Rel<{ id: string; name: string; status: string | null }>
  contact: Rel<{ id: string; name: string }>
  account: Rel<{ id: string; name: string }>
}

/**
 * Tasks on the last plan before this day (within a week) that were not
 * finished: their own blocks not ticked, and tasks listed inside bigger blocks.
 * Open ones get a lift in tomorrow's plan; finished ones drop out anyway as
 * only open tasks are loaded.
 */
export async function loadCarriedTaskIds(supabase: SupabaseClient, userId: string, dateKey: string): Promise<Set<string>> {
  const out = new Set<string>()
  const { data: prev } = await supabase
    .from('day_plans')
    .select('id')
    .eq('user_id', userId)
    .lt('plan_date', dateKey)
    .gte('plan_date', addDays(dateKey, -7))
    .order('plan_date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!prev) return out
  const { data: blocks } = await supabase.from('day_plan_blocks').select('task_id, status, items').eq('plan_id', prev.id)
  for (const b of (blocks ?? []) as { task_id: string | null; status: string; items: PlanItem[] | null }[]) {
    if (b.task_id && b.status !== 'done') out.add(b.task_id)
    for (const i of Array.isArray(b.items) ? b.items : []) if (i.id && i.type !== 'link') out.add(i.id)
  }
  return out
}

async function loadTasks(supabase: SupabaseClient, user: PlannerUser, dateKey: string, carried: Set<string> = new Set()): Promise<PlanTask[]> {
  const { end } = dayBounds(dateKey)
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select(
      'id, title, priority, status, due_date, estimate_minutes, engagement_id, assignee_person_id, labels, remind_at, contact_id, account_id, ' +
        'engagement:engagements(id, name, status), project:projects(id, name, status), contact:contacts(id, name), account:accounts(id, name)'
    )
    .in('status', ['backlog', 'in_progress', 'review'])
    // All open work: anything due or urgent sizes a project's block, the rest
    // tells the planner which projects are live. Follow-ups come up on their day.
    .or(`remind_at.is.null,remind_at.lt.${end}`)
    .order('due_date', { ascending: true, nullsFirst: false })
    .limit(800)
  if (error) throw new Error(error.message || 'Could not load tasks')

  return ((data ?? []) as unknown as TaskRow[])
    // Mine, plus unassigned: in this business an unassigned task is the owner's.
    .filter((t) => !t.assignee_person_id || t.assignee_person_id === user.personId)
    // Live work only: nothing from a paused, completed or cancelled project or engagement.
    .filter((t) => taskIsLive(one(t.engagement)?.status, one(t.project)?.status))
    .map((t) => {
      const labels = t.labels ?? []
      const contact = one(t.contact)
      const account = one(t.account)
      const isFollowUp = Boolean(t.remind_at) || labels.includes(FOLLOW_UP_LABEL)
      const who = [contact?.name, account?.name].filter(Boolean).join(', ') || null
      const href = isFollowUp && contact ? `/crm/contacts/${contact.id}` : isFollowUp && account ? `/crm/accounts/${account.id}` : `/my-work/${t.id}`
      return {
        id: t.id,
        title: t.title,
        priority: t.priority,
        status: t.status,
        dueDate: t.due_date,
        estimate: t.estimate_minutes,
        engagementId: t.engagement_id,
        engagementName: one(t.engagement)?.name ?? null,
        projectId: one(t.project)?.id ?? null,
        projectName: one(t.project)?.name ?? null,
        labels,
        remindAt: t.remind_at ? minutesOnDay(t.remind_at, dateKey) : null,
        isFollowUp,
        who,
        href,
        carried: carried.has(t.id),
      }
    })
}

async function loadEngagements(supabase: SupabaseClient, dateKey: string): Promise<PlanEngagement[]> {
  const all = await listEngagements({ excludeTerminal: true }, supabase)
  const live = all.filter((e) => {
    const status = String(e.status ?? '').toLowerCase()
    const included = Number(e.included_hours_monthly ?? 0)
    if (status !== 'active' || included <= 0) return false
    if (e.start_date && e.start_date > dateKey) return false
    if (e.end_date && e.end_date < dateKey) return false
    return true
  })
  if (!live.length) return []
  const hours = await currentPeriodHoursByEngagement(live, supabase)
  return live.map((e) => {
    const row = hours.get(e.id)
    return {
      id: e.id,
      name: e.name,
      includedHours: Number(e.included_hours_monthly ?? 0),
      usedHours: row?.used ?? 0,
      periodEnd: (row?.period ?? currentBillingPeriod(e)).end,
    }
  })
}

async function loadSales(supabase: SupabaseClient, userId: string): Promise<SalesInputs> {
  const out: SalesInputs = { callQueue: 0, callbacksDue: 0, leadsPending: 0 }
  const [queue, leads] = await Promise.all([
    import('@/lib/sales/queue').then(({ getSalesQueue }) => getSalesQueue(supabase, { forUserId: userId })).catch(() => []),
    supabase.from('lead_candidates').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ])
  out.callbacksDue = queue.filter((r) => r.bucket === 'callback').length
  out.callQueue = queue.length - out.callbacksDue
  out.leadsPending = leads.error ? 0 : (leads.count ?? 0)
  return out
}

// ── Reading a plan ───────────────────────────────────────────────────────────

export async function getDayPlan(supabase: SupabaseClient, userId: string, dateKey: string): Promise<DayPlanView> {
  const { data: plan, error } = await supabase
    .from('day_plans')
    .select(PLAN_SELECT)
    .eq('user_id', userId)
    .eq('plan_date', dateKey)
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return { plan: null, blocks: [], needsSql: true }
    throw new Error(error.message || 'Could not load the day plan')
  }
  if (!plan) return { plan: null, blocks: [], needsSql: false }
  const { data: blocks, error: blockError } = await supabase
    .from('day_plan_blocks')
    .select(BLOCK_SELECT)
    .eq('plan_id', plan.id)
    .order('start_at', { ascending: true })
  if (blockError) throw new Error(blockError.message || 'Could not load the day plan')
  return { plan: plan as unknown as DayPlanRow, blocks: (blocks ?? []) as DayPlanBlockRow[], needsSql: false }
}

function rowToBlock(row: DayPlanBlockRow, dateKey: string): PlannedBlock {
  return {
    kind: row.kind,
    start: minutesOnDay(row.start_at, dateKey),
    end: minutesOnDay(row.end_at, dateKey),
    title: row.title,
    detail: row.detail,
    items: Array.isArray(row.items) ? row.items : [],
    taskId: row.task_id,
    eventId: row.event_id,
    engagementId: row.engagement_id,
    locked: row.locked,
    status: row.status,
  }
}

// ── Building a plan ──────────────────────────────────────────────────────────

export interface GenerateResult {
  output: EngineOutput
  planId: string
  /** The day's calendar as planned around, and the plan's signature before this run. */
  events: EventRow[]
  previousSignature: string | null
}

/**
 * Plan (or replan) a day. Blocks you locked, ticked off, or that have already
 * started stay as they are; everything else is rebuilt from now (today) or from
 * the start of the day (any other day).
 */
export async function generateDayPlan(
  supabase: SupabaseClient,
  user: PlannerUser,
  dateKey: string,
  now: Date = new Date()
): Promise<GenerateResult> {
  const todayKey = londonTodayKey(now)
  const isToday = dateKey === todayKey
  const nowMinute = isToday ? minutesOnDay(now.toISOString(), dateKey) : null

  const existing = await getDayPlan(supabase, user.userId, dateKey)
  if (existing.needsSql) throw new Error('Run the day planner SQL first (supabase/migrations/20261213200000_day_planner.sql).')

  const keptRows = existing.blocks.filter((b) => {
    if (b.locked || b.status === 'done') return true
    if (nowMinute != null && minutesOnDay(b.start_at, dateKey) < nowMinute) return true
    return false
  })

  const carried = await loadCarriedTaskIds(supabase, user.userId, dateKey).catch(() => new Set<string>())
  const [settings, events, tasks, engagements, sales] = await Promise.all([
    loadPlannerSettings(supabase, user.userId),
    loadDayEvents(supabase, user.userId, dateKey),
    loadTasks(supabase, user, dateKey, carried),
    loadEngagements(supabase, dateKey).catch(() => [] as PlanEngagement[]),
    loadSales(supabase, user.userId),
  ])

  const output = planDay({
    dateKey,
    fromMinute: nowMinute,
    settings,
    events: events.map((e) => toPlanEvent(e, dateKey)),
    tasks,
    engagements,
    sales,
    kept: keptRows.map((r) => rowToBlock(r, dateKey)),
    myFirstName: (user.displayName ?? '').trim().split(/\s+/)[0]?.toLowerCase() || null,
  })

  const { data: plan, error } = await supabase
    .from('day_plans')
    .upsert(
      {
        user_id: user.userId,
        plan_date: dateKey,
        generated_at: now.toISOString(),
        warnings: output.warnings,
        overflow: output.overflow,
        stats: { ...output.stats, allDay: output.allDay },
        event_signature: eventSignature(events),
      },
      { onConflict: 'user_id,plan_date' }
    )
    .select('id')
    .single()
  if (error || !plan) throw new Error(error?.message || 'Could not save the plan')

  const keepIds = keptRows.map((r) => r.id)
  let del = supabase.from('day_plan_blocks').delete().eq('plan_id', plan.id)
  if (keepIds.length) del = del.not('id', 'in', `(${keepIds.join(',')})`)
  const { error: delError } = await del
  if (delError) throw new Error(delError.message || 'Could not clear the old plan')

  if (output.blocks.length) {
    const { error: insError } = await supabase.from('day_plan_blocks').insert(
      output.blocks.map((b) => ({
        plan_id: plan.id,
        user_id: user.userId,
        start_at: minutesToIso(dateKey, b.start),
        end_at: minutesToIso(dateKey, b.end),
        kind: b.kind,
        title: b.title,
        detail: b.detail,
        items: b.items,
        task_id: b.taskId,
        event_id: b.eventId,
        engagement_id: b.engagementId,
        locked: b.locked,
        status: b.status,
      }))
    )
    if (insError) throw new Error(insError.message || 'Could not save the plan')
  }

  return { output, planId: plan.id, events, previousSignature: existing.plan?.event_signature ?? null }
}
