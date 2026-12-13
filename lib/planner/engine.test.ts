import { describe, expect, it } from 'vitest'
import { planDay, retainerMinutesToday, taskScore, workDaysLeft, type EngineInput, type PlanTask } from './engine'
import { DEFAULT_PLANNER_SETTINGS, resolvePlannerSettings, toMinutes } from './settings'

const MON = '2026-12-14'
const SAT = '2026-12-19'
const t = (hhmm: string) => toMinutes(hhmm)

function task(partial: Partial<PlanTask> & { id: string }): PlanTask {
  return {
    title: partial.id,
    priority: 'normal',
    status: 'backlog',
    dueDate: MON,
    estimate: null,
    engagementId: null,
    engagementName: null,
    projectName: null,
    labels: [],
    remindAt: null,
    isFollowUp: false,
    who: null,
    href: `/my-work/${partial.id}`,
    ...partial,
  }
}

function input(partial: Partial<EngineInput> = {}): EngineInput {
  return {
    dateKey: MON,
    fromMinute: null,
    settings: DEFAULT_PLANNER_SETTINGS,
    events: [],
    tasks: [],
    engagements: [],
    sales: { callQueue: 0, callbacksDue: 0, leadsPending: 0 },
    kept: [],
    myFirstName: 'rob',
    ...partial,
  }
}

function overlaps(blocks: { start: number; end: number }[]) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start)
  return sorted.some((b, i) => i > 0 && b.start < sorted[i - 1].end)
}

describe('planDay', () => {
  it('puts the sales block at its usual time with the call queue in it', () => {
    const out = planDay(input({ sales: { callQueue: 12, callbacksDue: 2, leadsPending: 3 } }))
    const sales = out.blocks.filter((b) => b.kind === 'sales')
    expect(sales).toHaveLength(1)
    expect(sales[0].start).toBe(t('09:30'))
    expect(sales[0].end).toBe(t('11:30'))
    expect(sales[0].items.map((i) => i.title)).toEqual(['2 callbacks due', 'Call queue: 12 to call', '3 leads to review'])
  })

  it('never lets a task take the sales block, only a meeting moves it', () => {
    const out = planDay(input({
      events: [{ id: 'e1', title: 'Qola call', start: t('10:00'), end: t('11:00'), allDay: false, external: true }],
      tasks: [task({ id: 'big', priority: 'urgent', estimate: 120 })],
    }))
    const sales = out.blocks.filter((b) => b.kind === 'sales')
    const total = sales.reduce((s, b) => s + b.end - b.start, 0)
    // Sales keeps 09:30 to 10:00 and picks up after the call and its buffer until lunch; prep yields.
    expect(sales.map((b) => [b.start, b.end])).toEqual([[t('09:30'), t('10:00')], [t('11:10'), t('12:30')]])
    expect(total).toBe(110)
    expect(out.warnings[0]).toBe('Sales block cut to 1h50 by meetings (normally 2h).')
    expect(out.blocks.some((b) => b.kind === 'prep' && b.eventId === 'e1')).toBe(false)
    // The urgent 2h task goes in the first free 2h gap, not over sales time.
    const big = out.blocks.find((b) => b.taskId === 'big')!
    for (const s of sales) expect(big.start >= s.end || big.end <= s.start).toBe(true)
    expect(overlaps(out.blocks)).toBe(false)
  })

  it('adds prep before client meetings and a buffer after', () => {
    const out = planDay(input({
      settings: { ...DEFAULT_PLANNER_SETTINGS, salesMinutes: 0, lunchMinutes: 0 },
      events: [{ id: 'e1', title: 'Demo', start: t('14:00'), end: t('15:00'), allDay: false, external: true }],
      tasks: [task({ id: 'a', estimate: 60, priority: 'high' }), task({ id: 'b', estimate: 300, priority: 'high' })],
    }))
    const prep = out.blocks.find((b) => b.kind === 'prep')!
    expect([prep.start, prep.end]).toEqual([t('13:45'), t('14:00')])
    const after = out.blocks.filter((b) => b.start >= t('15:00'))
    expect(after.every((b) => b.start >= t('15:10'))).toBe(true)
  })

  it('moves lunch off a meeting', () => {
    const out = planDay(input({ events: [{ id: 'e1', title: 'Lunch meeting', start: t('12:30'), end: t('13:30'), allDay: false, external: false }] }))
    const lunch = out.blocks.find((b) => b.kind === 'lunch')!
    expect(lunch.start === t('13:40') || lunch.end <= t('12:30')).toBe(true)
  })

  it('orders tasks overdue first, then due today, then by priority', () => {
    const out = planDay(input({
      settings: { ...DEFAULT_PLANNER_SETTINGS, salesMinutes: 0, lunchMinutes: 0 },
      tasks: [
        task({ id: 'later', dueDate: '2026-12-18', priority: 'normal', estimate: 30 }),
        task({ id: 'today', dueDate: MON, priority: 'normal', estimate: 30 }),
        task({ id: 'late', dueDate: '2026-12-10', priority: 'low', estimate: 30 }),
      ],
    }))
    const order = out.blocks.filter((b) => b.kind === 'task').map((b) => b.taskId)
    expect(order).toEqual(['late', 'today', 'later'])
  })

  it('skips tasks waiting on someone else but keeps your move', () => {
    const out = planDay(input({
      tasks: [
        task({ id: 'theirs', labels: ['waiting-lee'], estimate: 30 }),
        task({ id: 'mine', labels: ['waiting-rob'], estimate: 30 }),
      ],
    }))
    const ids = out.blocks.map((b) => b.taskId).filter(Boolean)
    expect(ids).toContain('mine')
    expect(ids).not.toContain('theirs')
    expect(out.stats.waitingOnOthers).toBe(1)
  })

  it('leaves out low-priority backlog with no date', () => {
    const out = planDay(input({ tasks: [task({ id: 'someday', dueDate: null, priority: 'normal' })] }))
    expect(out.blocks.some((b) => b.taskId === 'someday')).toBe(false)
    expect(out.overflow).toHaveLength(0)
  })

  it('batches small tasks into one late admin block', () => {
    const out = planDay(input({
      tasks: [task({ id: 's1', estimate: 10 }), task({ id: 's2', estimate: 5 }), task({ id: 'big', estimate: 60 })],
    }))
    const admin = out.blocks.find((b) => b.kind === 'admin')!
    expect(admin.items.map((i) => i.id).sort()).toEqual(['s1', 's2'])
    expect(admin.end).toBe(t('17:30'))
    expect(admin.end - admin.start).toBe(15)
  })

  it('sizes a client block to retainer pace and packs its tasks into it', () => {
    // 20h a month, 8 used, period ends Thu 31 Dec: 14 work days from Mon 14 Dec.
    const engagement = { id: 'q', name: 'Qola', includedHours: 20, usedHours: 8, periodEnd: '2026-12-31' }
    expect(workDaysLeft(MON, '2026-12-31', DEFAULT_PLANNER_SETTINGS.workDays)).toBe(14)
    const out = planDay(input({
      engagements: [engagement],
      tasks: [task({ id: 'q1', engagementId: 'q', estimate: 30 }), task({ id: 'x', estimate: 30 })],
    }))
    const client = out.blocks.find((b) => b.kind === 'client')!
    // 12h / 14 days = 51 min, rounded up to the quarter hour.
    expect(client.end - client.start).toBe(60)
    expect(client.items.filter((i) => i.type === 'task').map((i) => i.id)).toEqual(['q1'])
    expect(out.blocks.some((b) => b.kind === 'task' && b.taskId === 'q1')).toBe(false)
  })

  it('warns when a retainer is behind pace', () => {
    const out = planDay(input({ engagements: [{ id: 'q', name: 'Qola', includedHours: 40, usedHours: 2, periodEnd: '2026-12-16' }] }))
    expect(out.warnings.some((w) => w.startsWith('Qola is behind pace'))).toBe(true)
    expect(out.blocks.find((b) => b.kind === 'client')!.end - out.blocks.find((b) => b.kind === 'client')!.start).toBe(180)
  })

  it('puts follow-ups due today in the sales block and keeps an afternoon one at its time', () => {
    const out = planDay(input({
      tasks: [
        task({ id: 'f1', isFollowUp: true, remindAt: t('09:00'), who: 'Steve, Brookweald', labels: ['follow-up'] }),
        task({ id: 'f2', isFollowUp: true, remindAt: t('15:00'), who: 'Ash' }),
        task({ id: 'old', isFollowUp: true, remindAt: -600 }),
        task({ id: 'future', isFollowUp: true, remindAt: 24 * 60 + t('09:00'), dueDate: '2026-12-15' }),
      ],
    }))
    const sales = out.blocks.find((b) => b.kind === 'sales')!
    expect(sales.items.filter((i) => i.type === 'reminder').map((i) => i.id)).toEqual(['old', 'f1'])
    const f2 = out.blocks.find((b) => b.taskId === 'f2')!
    expect(f2.kind).toBe('follow_up')
    expect(f2.start).toBe(t('15:00'))
    expect(out.blocks.some((b) => b.taskId === 'future' || b.items.some((i) => i.id === 'future'))).toBe(false)
  })

  it('replans from now around kept blocks without repeating their tasks', () => {
    const kept = [{
      kind: 'task' as const, start: t('09:00'), end: t('10:00'), title: 'done one', detail: null, items: [],
      taskId: 'a', eventId: null, engagementId: null, locked: false, status: 'done' as const,
    }]
    const out = planDay(input({
      fromMinute: t('13:02'),
      kept,
      tasks: [task({ id: 'a', estimate: 60 }), task({ id: 'b', estimate: 60 })],
    }))
    expect(out.blocks.some((b) => b.taskId === 'a')).toBe(false)
    expect(out.blocks.every((b) => b.start >= t('13:05') || b.kind === 'event')).toBe(true)
    expect(out.blocks.some((b) => b.taskId === 'b')).toBe(true)
  })

  it('sends what does not fit to overflow and says so', () => {
    const out = planDay(input({
      tasks: Array.from({ length: 12 }, (_, i) => task({ id: `t${i}`, estimate: 60, priority: 'high' })),
    }))
    expect(out.overflow.length).toBeGreaterThan(0)
    expect(out.warnings.some((w) => w.includes("didn't fit"))).toBe(true)
    expect(overlaps(out.blocks)).toBe(false)
    expect(out.blocks.every((b) => b.start >= t('08:30') && b.end <= t('17:30'))).toBe(true)
  })

  it('skips the sales block and client pace at the weekend', () => {
    const out = planDay(input({
      dateKey: SAT,
      engagements: [{ id: 'q', name: 'Qola', includedHours: 20, usedHours: 0, periodEnd: '2026-12-31' }],
    }))
    expect(out.blocks.some((b) => b.kind === 'sales' || b.kind === 'client')).toBe(false)
  })

  it('lists all-day events without blocking time', () => {
    const out = planDay(input({ events: [{ id: 'h', title: 'Bank holiday', start: 0, end: 1440, allDay: true, external: false }] }))
    expect(out.allDay).toEqual([{ id: 'h', title: 'Bank holiday' }])
    expect(out.blocks.some((b) => b.kind === 'sales')).toBe(true)
  })
})

describe('helpers', () => {
  it('scores overdue above due today above priority alone', () => {
    const overdue = taskScore(task({ id: 'a', dueDate: '2026-12-11', priority: 'low' }), MON, 'rob')
    const today = taskScore(task({ id: 'b', dueDate: MON, priority: 'normal' }), MON, 'rob')
    const urgentNoDate = taskScore(task({ id: 'c', dueDate: null, priority: 'urgent' }), MON, 'rob')
    expect(overdue).toBeGreaterThan(today)
    expect(today).toBeGreaterThan(urgentNoDate)
  })

  it('puts work carried over from the last plan ahead of the same task fresh', () => {
    const fresh = taskScore(task({ id: 'a', dueDate: MON, priority: 'normal' }), MON, 'rob')
    const carried = taskScore(task({ id: 'b', dueDate: MON, priority: 'normal', carried: true }), MON, 'rob')
    expect(carried).toBeGreaterThan(fresh)
  })

  it('spreads retainer hours over the work days left', () => {
    expect(retainerMinutesToday({ id: 'q', name: 'Q', includedHours: 10, usedHours: 10, periodEnd: '2026-12-31' }, MON, [1, 2, 3, 4, 5])).toBe(0)
    expect(retainerMinutesToday({ id: 'q', name: 'Q', includedHours: 10, usedHours: 5, periodEnd: '2026-12-18' }, MON, [1, 2, 3, 4, 5])).toBe(60)
  })

  it('reads stored settings over defaults and rejects nonsense', () => {
    const s = resolvePlannerSettings({ dayStart: '07:00', dayEnd: '06:00', salesMinutes: 9999, salesDays: [1, 9, 3], defaultMinutes: { high: '45' } })
    expect(s.dayStart).toBe('08:30')
    expect(s.salesMinutes).toBe(480)
    expect(s.salesDays).toEqual([1, 3])
    expect(s.defaultMinutes.high).toBe(45)
    expect(s.defaultMinutes.urgent).toBe(60)
  })
})
