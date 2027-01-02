import { describe, expect, it, vi } from 'vitest'
import { agentBriefInput, briefFromMetadata, londonHour, trailX } from '@/lib/agents/brief'
import { groupOverdue, toOverdueInvoices, type InvoiceRow, type TaskRow } from '@/lib/agents/command-centre'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const brief = { headline: 'Calls first', priorities: [{ title: 'Ring the list', why: 'It is ready', hour: 9.5 }] }

describe('agentBriefInput', () => {
  it('fills empty lists', () => {
    expect(agentBriefInput.parse(brief)).toMatchObject({ watch: [], handled: [] })
  })
  it('refuses links that are not https, and hours outside the day', () => {
    const withPriority = (extra: object) => ({ ...brief, priorities: [{ ...brief.priorities[0], ...extra }] })
    expect(agentBriefInput.safeParse(withPriority({ link: 'javascript:alert(1)' })).success).toBe(false)
    expect(agentBriefInput.safeParse(withPriority({ link: 'http://example.com' })).success).toBe(false)
    expect(agentBriefInput.safeParse(withPriority({ link: 'https://example.com' })).success).toBe(true)
    expect(agentBriefInput.safeParse(withPriority({ hour: 22 })).success).toBe(false)
  })
})

describe('briefFromMetadata', () => {
  it('reads a saved brief and ignores anything else', () => {
    expect(briefFromMetadata({ brief, request_note: 'x' })?.headline).toBe('Calls first')
    expect(briefFromMetadata({})).toBeNull()
    expect(briefFromMetadata(null)).toBeNull()
    expect(briefFromMetadata({ brief: { headline: 'No priorities' } })).toBeNull()
  })
})

describe('the trail', () => {
  it('uses London time, in winter and summer', () => {
    expect(londonHour('2027-01-04T13:30:00Z')).toBe(13.5)
    expect(londonHour('2027-07-05T13:30:00Z')).toBe(14.5)
  })
  it('keeps early and late hours on the trail', () => {
    expect(trailX(5, 1000, 50)).toBe(50)
    expect(trailX(13, 1000, 50)).toBe(500)
    expect(trailX(22, 1000, 50)).toBe(950)
  })
})

describe('toOverdueInvoices', () => {
  const row = (extra: Partial<InvoiceRow>): InvoiceRow => ({
    id: 'i', invoice_number: 'TH-1', due_date: '2027-01-01', line_items: [{ id: 'l', description: 'Work', qty: 1, unit_price: 100 }],
    vat_rate: 0, currency: 'GBP', fx_rate_to_gbp: null, account: { name: 'Acme' }, ...extra,
  })
  it('converts to pounds and puts the biggest first', () => {
    const out = toOverdueInvoices([row({ id: 'gbp', vat_rate: 20 }), row({ id: 'usd', currency: 'USD', fx_rate_to_gbp: '1.5' })], '2027-01-04')
    expect(out.map((i) => [i.id, i.gbp, i.daysLate])).toEqual([['usd', 150, 3], ['gbp', 120, 3]])
  })
  it('leaves out test invoices and foreign ones with no rate', () => {
    expect(toOverdueInvoices([row({ line_items: [{ id: 'l', description: 'Test', qty: 1, unit_price: 1 }] }), row({ currency: 'EUR' })], '2027-01-04')).toEqual([])
  })
})

describe('groupOverdue', () => {
  it('groups by project, then engagement, biggest first with high priority leading', () => {
    const task = (id: string, priority: string, project: string | null, engagement: string | null = null): TaskRow => ({
      id, title: id, priority, project: project ? { name: project } : null, engagement: engagement ? [{ name: engagement }] : null,
    })
    const groups = groupOverdue([task('a', 'normal', null, 'Retainer'), task('b', 'normal', 'App'), task('c', 'urgent', 'App'), task('d', 'low', null)])
    expect(groups.map((g) => [g.name, g.tasks.map((t) => t.id)])).toEqual([['App', ['c', 'b']], ['Retainer', ['a']], ['No project', ['d']]])
  })
})
