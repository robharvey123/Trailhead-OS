import { describe, expect, it } from 'vitest'
import { groupByPhase, groupByStatus } from './grouping'
import type { EngagementTaskWithRelations } from '@/lib/types'

const t = (id: string, status: string, phase_id: string | null = null, due_date: string | null = null) =>
  ({ id, title: id, status, phase_id, due_date, priority: 'normal', labels: [], position: 0, created_at: '2026-12-01' }) as unknown as EngagementTaskWithRelations

describe('task views', () => {
  it('lists open work first and folds done away', () => {
    const g = groupByStatus([t('a', 'done'), t('b', 'backlog'), t('c', 'in_progress')])
    expect(g.map((x) => x.key)).toEqual(['in_progress', 'backlog', 'done'])
    expect(g.find((x) => x.key === 'done')?.collapsed).toBe(true)
    expect(g.find((x) => x.key === 'backlog')?.collapsed).toBe(false)
  })

  it('groups open tasks by phase in plan order, loose ones last', () => {
    const phases = [{ id: 'p1', name: 'Discovery' }, { id: 'p2', name: 'Build' }]
    const g = groupByPhase([t('a', 'backlog', 'p2'), t('b', 'done', 'p1'), t('c', 'in_progress', null), t('d', 'review', 'gone')], phases)
    expect(g.map((x) => x.label)).toEqual(['Build', 'No phase'])
    expect(g[1].tasks.map((x) => x.id).sort()).toEqual(['c', 'd'])
  })
})
