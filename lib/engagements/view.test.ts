import { describe, expect, it } from 'vitest'
import { attentionFor, engagementTabFor, hoursState, resolveEngagementTab, sumByCurrency, termState } from './view'

const base = { status: 'Active', end_date: null, notice_date: null, auto_renews: false, renewal_term_months: null }

describe('engagement view helpers', () => {
  it('groups statuses into tabs', () => {
    expect(engagementTabFor('Active')).toBe('active')
    expect(engagementTabFor('Draft')).toBe('paused')
    expect(engagementTabFor('Paused')).toBe('paused')
    expect(engagementTabFor('Terminated')).toBe('ended')
    expect(engagementTabFor('Completed')).toBe('ended')
  })

  it('reads hours against the allowance', () => {
    expect(hoursState(10, 20)).toMatchObject({ pct: 50, tone: 'ok', label: '10 / 20h' })
    expect(hoursState(17, 20).tone).toBe('soon')
    expect(hoursState(22.5, 20)).toMatchObject({ pct: 113, tone: 'late' })
    expect(hoursState(4, null)).toMatchObject({ pct: null, label: '4h' })
  })

  it('flags notice inside 45 days, urgent inside 14', () => {
    expect(termState({ ...base, end_date: '2027-03-31', notice_date: '2027-01-10' }, '2026-12-07')).toMatchObject({ tone: 'soon', note: 'Notice due in 34 days' })
    expect(termState({ ...base, end_date: '2027-03-31', notice_date: '2026-12-15' }, '2026-12-07')).toMatchObject({ tone: 'late', note: 'Notice due in 8 days' })
    expect(termState({ ...base, end_date: '2027-06-30', notice_date: '2027-04-01' }, '2026-12-07').note).toBeNull()
    expect(termState(base, '2026-12-07').label).toBe('Rolling')
    expect(termState({ ...base, status: 'Terminated', end_date: '2026-10-01', notice_date: '2026-11-20' }, '2026-12-07').note).toBeNull()
  })

  it('lists what needs attention, and nothing once ended', () => {
    const items = attentionFor(
      { ...base, end_date: '2027-01-31', notice_date: '2026-12-10', hoursUsed: 32, hoursIncluded: 20, overageThreshold: 8, feesToInvoice: 2, openApprovals: 1, overdueInvoices: 1 },
      '2026-12-07'
    )
    expect(items.map((i) => i.key)).toEqual(['notice', 'hours', 'overdue', 'fees', 'approvals'])
    expect(items[1]).toMatchObject({ tone: 'late', action: { tab: 'team' } })
    const small = attentionFor({ ...base, hoursUsed: 22, hoursIncluded: 20, overageThreshold: 8, feesToInvoice: 0, openApprovals: 0, overdueInvoices: 0 }, '2026-12-07')
    expect(small[0]).toMatchObject({ key: 'hours', tone: 'soon' })
    expect(attentionFor({ ...base, status: 'Terminated', hoursUsed: 99, hoursIncluded: 1, overageThreshold: 0, feesToInvoice: 3, openApprovals: 0, overdueInvoices: 0 }, '2026-12-07')).toEqual([])
  })

  it('maps old tab names onto the new tabs', () => {
    expect(resolveEngagementTab('Time')).toBe('time')
    expect(resolveEngagementTab('Weekly Updates')).toBe('documents')
    expect(resolveEngagementTab('Milestones')).toBe('tier1')
    expect(resolveEngagementTab('Approvals')).toBe('team')
    expect(resolveEngagementTab('Timeline')).toBe('activity')
    expect(resolveEngagementTab('nonsense')).toBe('overview')
    expect(resolveEngagementTab(null)).toBe('overview')
  })

  it('never adds money across currencies', () => {
    expect(sumByCurrency([{ amount: 1000, currency: 'EUR' }, { amount: 500, currency: 'GBP' }, { amount: 250, currency: 'EUR' }, { amount: null, currency: 'GBP' }])).toEqual([
      { currency: 'GBP', amount: 500 },
      { currency: 'EUR', amount: 1250 },
    ])
  })
})
