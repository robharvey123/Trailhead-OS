'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { syncPlanToGoogleSafe } from '@/lib/planner/gcal'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { generateDayPlan, loadPlannerSettings } from '@/lib/planner/service'
import { minutesOnDay, minutesToIso } from '@/lib/planner/time'
import { addDays, londonTodayKey, weekday } from '@/lib/tasks/dates'
import { londonKeyOf } from '@/lib/tasks/reminders'
import type { OverflowItem } from '@/lib/planner/engine'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function revalidate() {
  revalidatePath('/today')
  revalidatePath('/dashboard')
}

/** Mirror the day into Google Calendar once the response has gone. */
function syncGoogle(userId: string, dateKey: string) {
  after(() => syncPlanToGoogleSafe(userId, dateKey))
}

function revalidateTasks(taskId?: string) {
  revalidatePath('/tasks')
  if (taskId) revalidatePath(`/my-work/${taskId}`)
}

/** Build or rebuild the plan for a day, keeping locked, done and started blocks. */
export async function planDayAction(dateKey: string): Promise<{ error?: string; warnings?: string[]; blocks?: number; overflow?: number }> {
  if (!DATE_RE.test(dateKey)) return { error: 'Bad date' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const profile = await getCurrentProfile(supabase)
  try {
    const { output } = await generateDayPlan(supabase, {
      userId: user.id,
      personId: profile?.person_id ?? null,
      displayName: profile?.display_name ?? null,
    }, dateKey)
    revalidate()
    syncGoogle(user.id, dateKey)
    return { warnings: output.warnings, blocks: output.blocks.length, overflow: output.overflow.length }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not plan the day' }
  }
}

async function blockForUser(id: string) {
  if (!UUID_RE.test(id)) return { error: 'Bad block' as const }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' as const }
  const { data, error } = await supabase
    .from('day_plan_blocks')
    .select('id, plan_id, kind, task_id, start_at, end_at')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) return { error: 'That block has gone. Refresh the page.' as const }
  return { supabase, user, block: data as { id: string; plan_id: string; kind: string; task_id: string | null; start_at: string; end_at: string } }
}

/** Move or resize a block. Moving pins it, so a replan leaves it where you put it. */
export async function moveBlock(id: string, startIso: string, endIso: string): Promise<{ error?: string }> {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return { error: 'Bad time' }
  if (end.getTime() - start.getTime() > 12 * 3_600_000) return { error: 'A block can be 12 hours at most' }
  const res = await blockForUser(id)
  if ('error' in res) return { error: res.error }
  const { error } = await res.supabase
    .from('day_plan_blocks')
    .update({ start_at: start.toISOString(), end_at: end.toISOString(), locked: true })
    .eq('id', id)
  if (error) return { error: error.message }
  revalidate()
  syncGoogle(res.user.id, londonKeyOf(res.block.start_at))
  if (londonKeyOf(start.toISOString()) !== londonKeyOf(res.block.start_at)) syncGoogle(res.user.id, londonKeyOf(start.toISOString()))
  return {}
}

/** Set a block's start and end from "HH:MM" on its day (the time editor on phones). */
export async function setBlockTimes(id: string, dateKey: string, start: string, end: string): Promise<{ error?: string }> {
  if (!DATE_RE.test(dateKey) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return { error: 'Bad time' }
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  if (toMin(end) <= toMin(start)) return { error: 'End must be after start' }
  return moveBlock(id, minutesToIso(dateKey, toMin(start)), minutesToIso(dateKey, toMin(end)))
}

export async function setBlockLocked(id: string, locked: boolean): Promise<{ error?: string }> {
  const res = await blockForUser(id)
  if ('error' in res) return { error: res.error }
  const { error } = await res.supabase.from('day_plan_blocks').update({ locked }).eq('id', id)
  if (error) return { error: error.message }
  revalidate()
  return {}
}

/** Tick a block off. A task or follow-up block completes its task too. */
export async function setBlockDone(id: string, done: boolean): Promise<{ error?: string }> {
  const res = await blockForUser(id)
  if ('error' in res) return { error: res.error }
  const { supabase, block } = res
  const { error } = await supabase.from('day_plan_blocks').update({ status: done ? 'done' : 'planned' }).eq('id', id)
  if (error) return { error: error.message }
  syncGoogle(res.user.id, londonKeyOf(block.start_at))
  if (block.task_id && (block.kind === 'task' || block.kind === 'follow_up')) {
    const { error: taskError } = await supabase
      .from('engagement_tasks')
      .update({ status: done ? 'done' : 'backlog' })
      .eq('id', block.task_id)
    if (taskError) return { error: taskError.message }
    revalidateTasks(block.task_id)
  }
  revalidate()
  return {}
}

/** Take a block off today's plan (the task itself is untouched). */
export async function removeBlock(id: string): Promise<{ error?: string }> {
  const res = await blockForUser(id)
  if ('error' in res) return { error: res.error }
  const { error } = await res.supabase.from('day_plan_blocks').delete().eq('id', id)
  if (error) return { error: error.message }
  revalidate()
  syncGoogle(res.user.id, londonKeyOf(res.block.start_at))
  return {}
}

/** Tick a task inside a sales, client or admin block. */
export async function setItemDone(taskId: string, done: boolean): Promise<{ error?: string }> {
  if (!UUID_RE.test(taskId)) return { error: 'Bad task' }
  const supabase = await createClient()
  const { error } = await supabase.from('engagement_tasks').update({ status: done ? 'done' : 'backlog' }).eq('id', taskId)
  if (error) return { error: error.message }
  revalidateTasks(taskId)
  revalidate()
  return {}
}

/** The next work day after `dateKey`, by the planner's work days. */
function nextWorkDay(dateKey: string, workDays: number[]): string {
  for (let i = 1; i <= 7; i++) {
    const k = addDays(dateKey, i)
    if (!workDays.length || workDays.includes(weekday(k))) return k
  }
  return addDays(dateKey, 1)
}

/**
 * Push a task to the next work day: its due date moves (and a follow-up's
 * reminder moves to the same time that day). It comes off this day's plan,
 * from its own block, from inside a bigger block, and from the overflow list.
 */
export async function pushTaskToTomorrow(taskId: string, dateKey: string): Promise<{ error?: string; to?: string }> {
  if (!UUID_RE.test(taskId) || !DATE_RE.test(dateKey)) return { error: 'Bad task' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  const settings = await loadPlannerSettings(supabase, user.id)
  const base = dateKey < londonTodayKey() ? londonTodayKey() : dateKey
  const to = nextWorkDay(base, settings.workDays)

  const { data: task, error: readError } = await supabase.from('engagement_tasks').select('remind_at').eq('id', taskId).maybeSingle()
  if (readError || !task) return { error: readError?.message ?? 'Task not found' }
  const patch: Record<string, unknown> = { due_date: to }
  if (task.remind_at) {
    const minutes = ((minutesOnDay(task.remind_at as string, londonKeyOf(task.remind_at as string)) % 1440) + 1440) % 1440
    patch.remind_at = minutesToIso(to, minutes)
    patch.reminded_at = null
  }
  const { error } = await supabase.from('engagement_tasks').update(patch).eq('id', taskId)
  if (error) return { error: error.message }

  const { data: plan } = await supabase
    .from('day_plans')
    .select('id, overflow')
    .eq('user_id', user.id)
    .eq('plan_date', dateKey)
    .maybeSingle()
  if (plan) {
    await supabase.from('day_plan_blocks').delete().eq('plan_id', plan.id).eq('task_id', taskId).eq('status', 'planned')
    const { data: withItems } = await supabase.from('day_plan_blocks').select('id, items').eq('plan_id', plan.id)
    for (const b of (withItems ?? []) as { id: string; items: { id?: string }[] }[]) {
      if (!Array.isArray(b.items) || !b.items.some((i) => i.id === taskId)) continue
      await supabase.from('day_plan_blocks').update({ items: b.items.filter((i) => i.id !== taskId) }).eq('id', b.id)
    }
    const overflow = (Array.isArray(plan.overflow) ? plan.overflow : []) as OverflowItem[]
    if (overflow.some((o) => o.taskId === taskId)) {
      await supabase.from('day_plans').update({ overflow: overflow.filter((o) => o.taskId !== taskId) }).eq('id', plan.id)
    }
  }

  revalidateTasks(taskId)
  revalidate()
  if (plan) syncGoogle(user.id, dateKey)
  return { to }
}

/** Set how long a task takes (null = the default for its priority). */
export async function setTaskEstimate(taskId: string, minutes: number | null): Promise<{ error?: string }> {
  if (!UUID_RE.test(taskId)) return { error: 'Bad task' }
  if (minutes != null && (!Number.isInteger(minutes) || minutes <= 0 || minutes > 960)) return { error: 'Pick a length up to 16 hours' }
  const supabase = await createClient()
  const { error } = await supabase.from('engagement_tasks').update({ estimate_minutes: minutes }).eq('id', taskId)
  if (error) {
    if (/estimate_minutes/.test(error.message)) return { error: 'Run the day planner SQL first' }
    return { error: error.message }
  }
  revalidateTasks(taskId)
  return {}
}

/** Move several tasks to the next work day (the wrap-up's "Move all"). */
export async function pushTasksToTomorrow(taskIds: string[], dateKey: string): Promise<{ error?: string; moved?: number; to?: string }> {
  if (!Array.isArray(taskIds) || taskIds.length > 100) return { error: 'Bad tasks' }
  let moved = 0
  let to: string | undefined
  for (const id of taskIds) {
    const res = await pushTaskToTomorrow(id, dateKey)
    if (res.error) return { error: res.error, moved, to }
    moved++
    to = res.to
  }
  return { moved, to }
}

/**
 * Log a client block (or a task block on an engagement) to that engagement's
 * timesheet, once. The entry is dated the block's day; a task block links the task.
 */
export async function logBlockTime(id: string, minutes: number, note?: string): Promise<{ error?: string }> {
  if (!Number.isInteger(minutes) || minutes <= 0 || minutes > 12 * 60) return { error: 'Pick a length up to 12 hours' }
  if (!UUID_RE.test(id)) return { error: 'Bad block' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const { data, error } = await supabase.from('day_plan_blocks').select('*').eq('id', id).maybeSingle()
  if (error || !data) return { error: 'That block has gone. Refresh the page.' }
  const block = data as {
    kind: string
    title: string
    start_at: string
    task_id: string | null
    engagement_id: string | null
    items: { title: string; type: string }[] | null
    time_entry_id?: string | null
  }
  if (!('time_entry_id' in data)) return { error: 'Run the day planner phase 2 SQL first' }
  if (block.time_entry_id) return { error: 'Already logged' }
  if (!block.engagement_id || (block.kind !== 'client' && block.kind !== 'task')) return { error: 'Only client time can be logged from here' }

  const itemTitles = (Array.isArray(block.items) ? block.items : []).filter((i) => i.type !== 'link').map((i) => i.title)
  const description = note?.trim() || (itemTitles.length ? `${block.title}: ${itemTitles.join(', ')}` : block.title)

  const { createTimeEntry } = await import('@/lib/db/timesheet')
  try {
    const entry = await createTimeEntry(
      {
        engagement_id: block.engagement_id,
        task_id: block.kind === 'task' ? block.task_id : null,
        entry_date: londonKeyOf(block.start_at),
        duration_minutes: minutes,
        description: description.slice(0, 500),
      },
      supabase
    )
    const { error: linkError } = await supabase.from('day_plan_blocks').update({ time_entry_id: entry.id }).eq('id', id)
    if (linkError) return { error: linkError.message }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not log the time' }
  }
  revalidatePath(`/engagements/${block.engagement_id}`)
  revalidatePath('/timesheet')
  revalidate()
  return {}
}

/**
 * Put a block on a day's plan by hand (or from the planner chat): time held
 * for something, optionally a task. It's pinned, so replanning works around it.
 */
export async function addBlock(input: {
  dateKey: string
  start: string
  end: string
  title: string
  taskId?: string | null
  kind?: 'task' | 'admin' | 'sales' | 'client' | 'prep'
  engagementId?: string | null
  detail?: string | null
}): Promise<{ error?: string; id?: string }> {
  const { dateKey, start, end } = input
  if (!DATE_RE.test(dateKey) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return { error: 'Bad time' }
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  if (toMin(end) <= toMin(start)) return { error: 'End must be after start' }
  const title = input.title.trim().slice(0, 200)
  if (!title) return { error: 'Give it a title' }
  if (input.taskId && !UUID_RE.test(input.taskId)) return { error: 'Bad task' }
  if (input.engagementId && !UUID_RE.test(input.engagementId)) return { error: 'Bad engagement' }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  let { data: plan } = await supabase.from('day_plans').select('id').eq('user_id', user.id).eq('plan_date', dateKey).maybeSingle()
  if (!plan) {
    const { data: created, error } = await supabase
      .from('day_plans')
      .insert({ user_id: user.id, plan_date: dateKey, warnings: [], overflow: [], stats: {} })
      .select('id')
      .single()
    if (error || !created) return { error: error?.message ?? 'Could not start a plan for that day' }
    plan = created
  }

  let engagementId = input.engagementId ?? null
  if (input.taskId && !engagementId) {
    const { data: task } = await supabase.from('engagement_tasks').select('engagement_id').eq('id', input.taskId).maybeSingle()
    engagementId = (task?.engagement_id as string | null | undefined) ?? null
  }

  const { data, error } = await supabase
    .from('day_plan_blocks')
    .insert({
      plan_id: plan.id,
      user_id: user.id,
      start_at: minutesToIso(dateKey, toMin(start)),
      end_at: minutesToIso(dateKey, toMin(end)),
      kind: input.kind ?? 'task',
      title,
      detail: input.detail?.trim().slice(0, 300) || null,
      items: [],
      task_id: input.taskId ?? null,
      event_id: null,
      engagement_id: engagementId,
      locked: true,
      status: 'planned',
    })
    .select('id')
    .single()
  if (error || !data) return { error: error?.message ?? 'Could not add the block' }

  if (input.taskId) {
    // Off the "didn't fit" list now it has a slot.
    const { data: p } = await supabase.from('day_plans').select('overflow').eq('id', plan.id).maybeSingle()
    const overflow = (Array.isArray(p?.overflow) ? p.overflow : []) as OverflowItem[]
    if (overflow.some((o) => o.taskId === input.taskId)) {
      await supabase.from('day_plans').update({ overflow: overflow.filter((o) => o.taskId !== input.taskId) }).eq('id', plan.id)
    }
  }
  revalidate()
  syncGoogle(user.id, dateKey)
  return { id: data.id as string }
}
