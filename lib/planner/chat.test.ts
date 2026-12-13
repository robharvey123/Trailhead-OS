import { describe, expect, it } from 'vitest'
import { blockRefs, describePlan, systemPrompt } from './chat'
import type { DayPlanBlockRow } from './service'
import { DEFAULT_PLANNER_SETTINGS, toMinutes } from './settings'
import { minutesToIso } from './time'

const DAY = '2026-12-14'
const at = (t: string) => minutesToIso(DAY, toMinutes(t))
const row = (id: string, p: Partial<DayPlanBlockRow>, from: string, to: string): DayPlanBlockRow => ({
  id, plan_id: 'p', kind: 'task', title: id, detail: null, items: [], task_id: null, event_id: null, engagement_id: null,
  locked: false, status: 'planned', ...p, start_at: at(from), end_at: at(to),
})

describe('planner chat context', () => {
  it('numbers blocks by time and lists them with flags, items and overflow', () => {
    const refs = blockRefs([
      row('late', { kind: 'admin', items: [{ type: 'task', id: 't9', title: 'Expenses', href: '/' }] }, '17:00', '17:30'),
      row('early', { kind: 'event', title: 'Qola call', locked: true }, '09:00', '09:30'),
    ])
    expect([...refs.keys()]).toEqual(['B1', 'B2'])
    expect(refs.get('B1')!.id).toBe('early')
    const text = describePlan(DAY, refs, [{ taskId: 't1', title: 'Deck', minutes: 60, priority: 'high', dueDate: DAY, href: '/', reason: 'No room today' }], ['Sales cut'], new Date(at('10:00')), DAY)
    expect(text).toContain('Day: 2026-12-14 (today, now 10:00)')
    expect(text).toContain('B1 09:00-09:30 meeting: Qola call {pinned, started/past}')
    expect(text).toContain('B2 17:00-17:30 admin block: late | inside: Expenses [task t9]')
    expect(text).toContain('- Deck [task t1] 1h, high, due 2026-12-14 (No room today)')
    expect(text).toContain('- Sales cut')
  })

  it('tells Claude the rules and the house style', () => {
    const p = systemPrompt(DEFAULT_PLANNER_SETTINGS, 'PLAN')
    expect(p).toContain('protected sales block at 09:30')
    expect(p).toContain('No em dashes')
    expect(p.endsWith('PLAN')).toBe(true)
  })
})
