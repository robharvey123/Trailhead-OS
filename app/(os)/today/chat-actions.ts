'use server'

import type Anthropic from '@anthropic-ai/sdk'
import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'
import { getCurrentProfile } from '@/lib/auth/roles'
import { blockRefs, describePlan, PLANNER_TOOLS, systemPrompt, type ChatTurn } from '@/lib/planner/chat'
import { getDayPlan, loadPlannerSettings } from '@/lib/planner/service'
import { londonTodayKey } from '@/lib/tasks/dates'
import { createClient } from '@/lib/supabase/server'
import {
  addBlock,
  moveBlock,
  planDayAction,
  pushTaskToTomorrow,
  removeBlock,
  setBlockDone,
  setBlockLocked,
  setTaskEstimate,
} from './actions'
import { minutesToIso } from '@/lib/planner/time'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_STEPS = 8

type Input = Record<string, unknown>

/**
 * Talk to the day planner. Claude sees the day's plan and can move, add, remove,
 * tick and pin blocks, push tasks, set estimates, look tasks up and replan,
 * through the same actions as the page. History lives in the browser.
 */
export async function askPlanner(dateKey: string, history: ChatTurn[]): Promise<{ error?: string; reply?: string; changed?: boolean }> {
  if (!DATE_RE.test(dateKey)) return { error: 'Bad date' }
  if (!process.env.ANTHROPIC_API_KEY) return { error: 'ANTHROPIC_API_KEY is not set' }
  const turns = (Array.isArray(history) ? history : [])
    .filter((t) => (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && t.text.trim())
    .slice(-20)
    .map((t) => ({ role: t.role, content: t.text.slice(0, 4000) }))
  if (!turns.length || turns[turns.length - 1].role !== 'user') return { error: 'Say something first' }
  // The API wants the conversation to open with the user.
  while (turns.length && turns[0].role !== 'user') turns.shift()

  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return { error: 'Not signed in' }
  const settings = await loadPlannerSettings(supabase, profile.id)
  const todayKey = londonTodayKey()

  let refs = new Map<string, Awaited<ReturnType<typeof getDayPlan>>['blocks'][number]>()
  async function planText(): Promise<string> {
    const view = await getDayPlan(supabase, profile!.id, dateKey)
    refs = blockRefs(view.blocks)
    return describePlan(dateKey, refs, view.plan?.overflow ?? [], view.plan?.warnings ?? [], new Date(), todayKey)
  }

  let changed = false

  async function runTool(name: string, input: Input): Promise<string> {
    const ref = typeof input.ref === 'string' ? input.ref.trim().toUpperCase() : ''
    const block = ref ? refs.get(ref) : undefined
    const needBlock = ['move_block', 'remove_block', 'mark_done', 'pin_block'].includes(name)
    if (needBlock && !block) return `No block ${ref || '(none given)'}. Use a ref from the latest plan.`
    const taskId = typeof input.task_id === 'string' ? input.task_id.trim() : ''
    if (taskId && !UUID_RE.test(taskId)) return 'That is not a task id. Use find_tasks.'
    const time = (v: unknown) => (typeof v === 'string' && TIME_RE.test(v.trim()) ? v.trim() : null)

    let res: { error?: string } = {}
    switch (name) {
      case 'move_block': {
        const start = time(input.start)
        const end = time(input.end)
        if (!start || !end) return 'Give start and end as HH:MM.'
        const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
        res = await moveBlock(block!.id, minutesToIso(dateKey, toMin(start)), minutesToIso(dateKey, toMin(end)))
        break
      }
      case 'add_block': {
        const start = time(input.start)
        const end = time(input.end)
        if (!start || !end) return 'Give start and end as HH:MM.'
        res = await addBlock({ dateKey, start, end, title: String(input.title ?? ''), taskId: taskId || null })
        break
      }
      case 'remove_block':
        res = await removeBlock(block!.id)
        break
      case 'mark_done':
        res = await setBlockDone(block!.id, true)
        break
      case 'pin_block':
        res = await setBlockLocked(block!.id, input.pinned !== false)
        break
      case 'push_to_tomorrow': {
        if (!taskId) return 'Give a task_id.'
        const r = await pushTaskToTomorrow(taskId, dateKey)
        if (r.error) return `Failed: ${r.error}`
        changed = true
        return `Moved to ${r.to}.\n\n${await planText()}`
      }
      case 'set_estimate': {
        const minutes = Number(input.minutes)
        if (!taskId || !Number.isInteger(minutes)) return 'Give task_id and whole minutes.'
        res = await setTaskEstimate(taskId, minutes)
        if (res.error) return `Failed: ${res.error}`
        return `Estimate set to ${minutes} minutes. Replan to use it.`
      }
      case 'find_tasks': {
        const q = String(input.query ?? '').trim().replace(/[%_,()]/g, ' ').slice(0, 80)
        if (!q) return 'Give some words to search for.'
        const { data, error } = await supabase
          .from('engagement_tasks')
          .select('id, title, priority, due_date, estimate_minutes, status')
          .in('status', ['backlog', 'in_progress', 'review'])
          .ilike('title', `%${q}%`)
          .order('due_date', { ascending: true, nullsFirst: false })
          .limit(10)
        if (error) return `Failed: ${error.message}`
        if (!data?.length) return 'No open tasks match.'
        return data
          .map((t) => `${t.title} [task ${t.id}] ${t.priority}${t.due_date ? `, due ${t.due_date}` : ''}${t.estimate_minutes ? `, ${t.estimate_minutes}m` : ''}, ${t.status}`)
          .join('\n')
      }
      case 'replan': {
        const r = await planDayAction(dateKey)
        if (r.error) return `Failed: ${r.error}`
        changed = true
        return `Replanned.\n\n${await planText()}`
      }
      default:
        return `Unknown tool ${name}.`
    }
    if (res.error) return `Failed: ${res.error}`
    changed = true
    return `Done.\n\n${await planText()}`
  }

  try {
    const system = systemPrompt(settings, await planText())
    const messages: Anthropic.MessageParam[] = turns
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await anthropic.messages.create({
        model: ANTHROPIC_MODELS.SONNET,
        // Thinking is on by default and counts against this, so leave room.
        max_tokens: 6000,
        system,
        tools: PLANNER_TOOLS,
        messages,
      })
      if (res.stop_reason !== 'tool_use') {
        const reply = res.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim()
        return { reply: reply || 'Done.', changed }
      }
      messages.push({ role: 'assistant', content: res.content as unknown as Anthropic.ContentBlockParam[] })
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const b of res.content) {
        if (b.type !== 'tool_use') continue
        const out = await runTool(b.name, (b.input ?? {}) as Input)
        results.push({ type: 'tool_result', tool_use_id: b.id, content: out })
      }
      messages.push({ role: 'user', content: results })
    }
    return { reply: 'That took more steps than I allow in one go. Have a look at the plan and tell me what still needs changing.', changed }
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 300) : 'The planner could not answer', changed }
  }
}
