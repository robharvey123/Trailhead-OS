// The planner chat: what Claude is told about the day, and the tools it can use
// to change it. Pure (no database, no API), so the context it sees can be tested.
// The loop that calls Claude and runs the tools is app/(os)/today/chat-actions.ts.

import type Anthropic from '@anthropic-ai/sdk'
import type { OverflowItem } from './engine'
import type { DayPlanBlockRow } from './service'
import { durationLabel, fromMinutes, type PlannerSettings } from './settings'
import { minutesOnDay } from './time'

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
}

/** Short references for blocks (B1, B2...), so Claude never handles raw ids. */
export function blockRefs(blocks: DayPlanBlockRow[]): Map<string, DayPlanBlockRow> {
  const sorted = [...blocks].sort((a, b) => a.start_at.localeCompare(b.start_at))
  return new Map(sorted.map((b, i) => [`B${i + 1}`, b]))
}

const KIND_LABEL: Record<string, string> = {
  event: 'meeting',
  prep: 'prep',
  sales: 'sales block',
  client: 'work block',
  task: 'task',
  admin: 'admin block',
  follow_up: 'follow-up',
  lunch: 'lunch',
}

/** The day as Claude sees it: one line per block, then what didn't fit and the warnings. */
export function describePlan(
  dateKey: string,
  refs: Map<string, DayPlanBlockRow>,
  overflow: OverflowItem[],
  warnings: string[],
  now: Date,
  todayKey: string
): string {
  const lines: string[] = []
  const nowMin = dateKey === todayKey ? minutesOnDay(now.toISOString(), dateKey) : null
  lines.push(`Day: ${dateKey}${dateKey === todayKey ? ` (today, now ${fromMinutes(nowMin ?? 0)})` : ''}`)
  if (!refs.size) lines.push('No plan yet for this day.')
  for (const [ref, b] of refs) {
    const start = minutesOnDay(b.start_at, dateKey)
    const end = minutesOnDay(b.end_at, dateKey)
    const flags = [b.locked ? 'pinned' : null, b.status === 'done' ? 'done' : null, nowMin != null && start < nowMin ? 'started/past' : null, b.time_entry_id ? 'time logged' : null].filter(Boolean)
    const items = Array.isArray(b.items) && b.items.length ? ` | inside: ${b.items.map((i) => (i.id ? `${i.title} [task ${i.id}]` : i.title)).join('; ')}` : ''
    lines.push(
      `${ref} ${fromMinutes(start)}-${fromMinutes(end)} ${KIND_LABEL[b.kind] ?? b.kind}: ${b.title}${b.detail ? ` (${b.detail})` : ''}${b.task_id ? ` [task ${b.task_id}]` : ''}${flags.length ? ` {${flags.join(', ')}}` : ''}${items}`
    )
  }
  if (overflow.length) {
    lines.push('', "Didn't fit:")
    for (const o of overflow) lines.push(`- ${o.title} [task ${o.taskId}] ${durationLabel(o.minutes)}, ${o.priority}${o.dueDate ? `, due ${o.dueDate}` : ''} (${o.reason})`)
  }
  if (warnings.length) lines.push('', 'Warnings:', ...warnings.map((w) => `- ${w}`))
  return lines.join('\n')
}

export function systemPrompt(settings: PlannerSettings, planText: string): string {
  return `You are the day planner inside Trailhead OS, the business operating system of Rob Harvey (Trailhead Holdings Ltd, UK). You plan his working day and talk it through with him.

How the plan is built (a fixed engine, which you can rerun with replan):
1. Calendar meetings are fixed, with a ${settings.bufferMinutes}m gap after each and ${settings.prepMinutes}m prep before client calls.
2. Lunch at ${settings.lunchStart} for ${settings.lunchMinutes}m.
3. A protected sales block at ${settings.salesStart} for ${durationLabel(settings.salesMinutes)} for Engineer OS and MVP Cricket lead generation: follow-ups due, callbacks, the call queue and new leads. Sales is his priority, so protect it. Only meetings move it.
4. Timed follow-ups at their reminder time.
5. The rest of the day goes in work blocks, one per live project or engagement (never a block per task). Retainers are sized to pace (hours left this month over work days left); other projects by the work due on them this week, most pressing first (overdue, due today, priority). Each block links to that project's task board and Rob picks the tasks there. Up to ${durationLabel(settings.clientBlockMax)} per block.
6. A ${settings.adminMinutes}m admin and inbox block late in the day. Follow-ups with no free slot go on "Didn't fit".
The planner does not schedule individual tasks. If Rob wants a specific job at a set time, add a pinned block for it.
Working day ${settings.dayStart} to ${settings.dayEnd}, London time.

Rules for changing the plan:
- Use the tools. Refer to blocks by their ref (B1, B2...) and tasks by their task id. Times are HH:MM London on the plan's day.
- Moving or adding a block pins it, so a replan works around it. Replan only rebuilds blocks that are not pinned, done or started.
- When he says he's busy, out, or wants time for something, add a block for it (it acts like a meeting the engine plans around) and then replan if other blocks clash.
- Pushing a task to tomorrow moves its due date. Say so when you do it.
- Never move a calendar meeting; tell him to move it in his calendar.
- Don't invent tasks, clients, numbers or meetings. Use find_tasks to look one up.
- After changes, reply with what changed in a sentence or two. Answer "why" questions from the engine rules and the block details.

Style: direct, brief, peer to peer. British English. Contractions are fine. No em dashes. Never use the words honest or honestly. No preamble.

The current plan:
${planText}`
}

export const PLANNER_TOOLS: Anthropic.Tool[] = [
  {
    name: 'move_block',
    description: 'Move or resize a block on the plan. Pins it.',
    input_schema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Block ref, e.g. B3' },
        start: { type: 'string', description: 'HH:MM' },
        end: { type: 'string', description: 'HH:MM' },
      },
      required: ['ref', 'start', 'end'],
    },
  },
  {
    name: 'add_block',
    description: 'Add a pinned block: time held for something (gym, school run, deep work, a call not in the calendar) or a slot for a specific task.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'HH:MM' },
        end: { type: 'string', description: 'HH:MM' },
        task_id: { type: 'string', description: 'Optional task id to do in this slot' },
      },
      required: ['title', 'start', 'end'],
    },
  },
  {
    name: 'remove_block',
    description: 'Take a block off the plan. Its task is untouched.',
    input_schema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] },
  },
  {
    name: 'mark_done',
    description: 'Tick a block off. A task or follow-up block completes its task too.',
    input_schema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] },
  },
  {
    name: 'pin_block',
    description: 'Pin or unpin a block. Pinned blocks stay put when replanning.',
    input_schema: { type: 'object', properties: { ref: { type: 'string' }, pinned: { type: 'boolean' } }, required: ['ref', 'pinned'] },
  },
  {
    name: 'push_to_tomorrow',
    description: "Move a task to the next work day (changes its due date) and take it off this day's plan.",
    input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] },
  },
  {
    name: 'set_estimate',
    description: 'Set how many minutes a task takes, so the planner sizes it right.',
    input_schema: { type: 'object', properties: { task_id: { type: 'string' }, minutes: { type: 'integer' } }, required: ['task_id', 'minutes'] },
  },
  {
    name: 'find_tasks',
    description: 'Search open tasks by words in the title. Returns id, title, priority, due date and estimate.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'replan',
    description: 'Rebuild the plan (from now, if it is today) around pinned, done and started blocks. Returns the new plan.',
    input_schema: { type: 'object', properties: {} },
  },
]
