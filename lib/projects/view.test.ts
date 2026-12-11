import { describe, expect, it } from 'vitest'
import { milestoneState, nextMilestone, planAxis, projectClient, projectTabFor, timelineState } from './view'

const m = (id: string, due_date: string, status = 'pending') => ({ id, title: id, due_date, status })

describe('project view helpers', () => {
  it('groups statuses into tabs', () => {
    expect(projectTabFor('active')).toBe('active')
    expect(projectTabFor('completed')).toBe('done')
    expect(projectTabFor('cancelled')).toBe('done')
    expect(projectTabFor('on_hold')).toBe('on_hold')
  })

  it('reads milestone dates', () => {
    expect(milestoneState(m('a', '2026-12-04'), '2026-12-07')).toEqual({ note: '3 days late', tone: 'late' })
    expect(milestoneState(m('a', '2026-12-07'), '2026-12-07').note).toBe('Due today')
    expect(milestoneState(m('a', '2026-12-12'), '2026-12-07')).toEqual({ note: 'In 5 days', tone: 'soon' })
    expect(milestoneState(m('a', '2026-12-01', 'achieved'), '2026-12-07').note).toBe('Achieved')
  })

  it('picks the earliest open milestone', () => {
    expect(nextMilestone([m('b', '2027-01-10'), m('a', '2026-12-20'), m('c', '2026-12-01', 'achieved')])?.id).toBe('a')
    expect(nextMilestone([m('c', '2026-12-01', 'achieved')])).toBeNull()
  })

  it('reads how far through its dates a project is', () => {
    expect(timelineState('2026-11-01', '2026-12-31', '2026-12-01', false)).toMatchObject({ pct: 50, note: '30 days left' })
    expect(timelineState('2026-10-01', '2026-11-30', '2026-12-07', false)).toMatchObject({ tone: 'late', note: '7 days past end' })
    expect(timelineState(null, null, '2026-12-07', false).label).toBe('No dates set')
  })

  it('places phases and milestones on one axis', () => {
    const axis = planAxis({
      projectStart: '2026-11-01',
      projectEnd: '2027-01-30',
      phases: [{ id: 'p1', start_date: '2026-11-01', end_date: '2026-12-01' }, { id: 'p2', start_date: null, end_date: null }],
      milestones: [{ id: 'm1', due_date: '2026-12-16' }],
      today: '2026-12-16',
    })
    expect(axis).not.toBeNull()
    expect(axis!.phases.p1).toEqual({ left: 0, width: (30 / 90) * 100 })
    expect(axis!.phases.p2).toBeNull()
    expect(axis!.milestones.m1).toBe(50)
    expect(axis!.today).toBe(50)
    expect(axis!.months.map((x) => x.label)).toEqual(['Dec', 'Jan'])
  })
})

describe('projectClient', () => {
  const qola = { id: 'q', name: 'Qola' }
  const own = { id: 'o', name: 'Trailhead Holdings Ltd' }
  it('takes the engagement end client when linked', () => {
    expect(projectClient(own, { id: 'e', end_client: qola })).toEqual({ client: qola, fromEngagement: true })
  })
  it('falls back to the project account for internal engagements and standalone projects', () => {
    expect(projectClient(own, { id: 'e', end_client: null })).toEqual({ client: own, fromEngagement: false })
    expect(projectClient(own, null)).toEqual({ client: own, fromEngagement: false })
    expect(projectClient(null, null)).toEqual({ client: null, fromEngagement: false })
  })
})
