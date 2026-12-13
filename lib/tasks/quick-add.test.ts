import { describe, expect, it } from 'vitest'
import { parseQuickAdd, readEstimate } from './quick-add'
import { bucketOf, groupByBucket, isMyMove, isWaitingOnOthers, waitingOn } from './grouping'
import { dueLabel, nextWeekday } from './dates'
import type { EngagementTaskWithRelations } from '@/lib/types'

// Wednesday 9 December 2026
const today = '2026-12-09'
const people = [
  { id: 'p-rob', name: 'Rob Harvey' },
  { id: 'p-fran', name: 'Francesca Harvey' },
  { id: 'p-fred', name: 'Freddie Harvey' },
]
const projects = [
  { id: 'pr-qola', name: 'Qola - UK/EU', engagement_id: 'e-qola' },
  { id: 'pr-add', name: 'Add Shutters website and SEO', engagement_id: 'e-add' },
]
const engagements = [{ id: 'e-mvp', name: 'MVP Cricket' }]
const ctx = { todayKey: today, people, projects, engagements }

describe('parseQuickAdd', () => {
  it('reads priority, project, person and a trailing day', () => {
    const r = parseQuickAdd('Chase Ash for cost breakdown !high #qola @fran fri', ctx)
    expect(r.title).toBe('Chase Ash for cost breakdown')
    expect(r.priority).toBe('high')
    expect(r.projectId).toBe('pr-qola')
    expect(r.engagementId).toBe('e-qola')
    expect(r.assigneePersonId).toBe('p-fran')
    expect(r.dueDate).toBe('2026-12-11')
  })

  it('leaves a weekday in the middle of a title alone', () => {
    const r = parseQuickAdd('Review Monday report', ctx)
    expect(r.title).toBe('Review Monday report')
    expect(r.dueDate).toBeNull()
  })

  it('reads a date after by / on / due anywhere', () => {
    const r = parseQuickAdd('Send deck by tomorrow to Steve', ctx)
    expect(r.title).toBe('Send deck to Steve')
    expect(r.dueDate).toBe('2026-12-10')
  })

  it('handles next week, in N days and day-month forms', () => {
    expect(parseQuickAdd('Plan Q1 next week', ctx).dueDate).toBe('2026-12-14')
    expect(parseQuickAdd('Renew domain in 3 days', ctx).dueDate).toBe('2026-12-12')
    expect(parseQuickAdd('Board pack 15/12', ctx).dueDate).toBe('2026-12-15')
    expect(parseQuickAdd('Board pack 20 jan', ctx).dueDate).toBe('2027-01-20')
    expect(parseQuickAdd('Year end 1/3/27', ctx).dueDate).toBe('2027-03-01')
  })

  it('rolls a past day-month into next year', () => {
    expect(parseQuickAdd('Renewal 1/12', ctx).dueDate).toBe('2027-12-01')
  })

  it('never turns the whole line into a date', () => {
    const r = parseQuickAdd('tomorrow', ctx)
    expect(r.title).toBe('tomorrow')
    expect(r.dueDate).toBeNull()
  })

  it('falls back to an engagement and leaves unknown tags in the title', () => {
    const r = parseQuickAdd('Fixture list #mvp #nothing', ctx)
    expect(r.engagementId).toBe('e-mvp')
    expect(r.projectId).toBeNull()
    expect(r.title).toBe('Fixture list #nothing')
  })

  it('reads short priority forms', () => {
    expect(parseQuickAdd('Pay VAT !u', ctx).priority).toBe('urgent')
    expect(parseQuickAdd('Tidy files !l', ctx).priority).toBe('low')
    expect(parseQuickAdd('Fix login !!', ctx).priority).toBe('high')
  })
})

describe('dates', () => {
  it('next weekday is strictly after today', () => {
    expect(nextWeekday(today, 3)).toBe('2026-12-16')
  })
  it('labels due dates', () => {
    expect(dueLabel('2026-12-09', today)).toBe('Today')
    expect(dueLabel('2026-12-10', today)).toBe('Tomorrow')
    expect(dueLabel('2026-12-07', today)).toBe('2d late')
    expect(dueLabel('2026-12-11', today)).toBe('Fri')
    expect(dueLabel('2026-12-24', today)).toBe('24 Dec')
    expect(dueLabel('2027-01-20', today)).toBe('20 Jan 27')
  })
})

describe('grouping', () => {
  it('buckets by due date', () => {
    expect(bucketOf('2026-12-01', today)).toBe('overdue')
    expect(bucketOf(today, today)).toBe('today')
    expect(bucketOf('2026-12-16', today)).toBe('week')
    expect(bucketOf('2026-12-17', today)).toBe('later')
    expect(bucketOf(null, today)).toBe('nodate')
  })

  it('orders groups and sorts within them', () => {
    const t = (id: string, due: string | null, priority: 'low' | 'normal' | 'high' | 'urgent' = 'normal') =>
      ({ id, due_date: due, priority, created_at: '2026-12-01T00:00:00Z' }) as EngagementTaskWithRelations
    const groups = groupByBucket([t('a', null, 'high'), t('b', '2026-12-08'), t('c', today, 'low'), t('d', today, 'urgent')], today)
    expect(groups.map((g) => g.key)).toEqual(['overdue', 'today', 'nodate'])
    expect(groups[1].tasks.map((x) => x.id)).toEqual(['d', 'c'])
  })

  it('reads waiting-on labels relative to me', () => {
    expect(waitingOn(['seo', 'waiting-lee'])).toEqual(['Lee'])
    expect(isWaitingOnOthers(['waiting-lee'], 'rob')).toBe(true)
    expect(isWaitingOnOthers(['waiting-rob'], 'rob')).toBe(false)
    expect(isMyMove(['waiting-rob'], 'rob')).toBe(true)
  })
})

describe('estimates', () => {
  it('reads ~45m, ~1h, ~1h30, ~1.5h and ~90 anywhere in the line', () => {
    expect(readEstimate('~45m')).toBe(45)
    expect(readEstimate('~1h')).toBe(60)
    expect(readEstimate('~1h30')).toBe(90)
    expect(readEstimate('~1h30m')).toBe(90)
    expect(readEstimate('~1.5h')).toBe(90)
    expect(readEstimate('~90')).toBe(90)
    expect(readEstimate('~soon')).toBeNull()
    expect(readEstimate('~0m')).toBeNull()
    const r = parseQuickAdd('Write Qola deck ~2h fri !high', { todayKey: '2026-12-14' })
    expect(r.title).toBe('Write Qola deck')
    expect(r.estimateMinutes).toBe(120)
    expect(r.dueDate).toBe('2026-12-18')
    expect(r.tokens.find((t) => t.kind === 'estimate')?.label).toBe('2h')
  })
})
