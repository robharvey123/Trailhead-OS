import { describe, expect, it } from 'vitest'
import { buildQuoteKpis, buildQuoteRows, quoteStageOf, quoteValues, type QuoteForList, type QuoteListAcceptance } from '@/lib/quotes/list'

const TODAY = '2027-01-20'

function q(over: Partial<QuoteForList> & { id: string }): QuoteForList {
  return {
    quote_number: `Q-${over.id}`,
    title: 'Website',
    status: 'sent',
    issue_date: '2027-01-01',
    valid_until: '2027-01-31',
    line_items: [{ id: 'l1', description: 'Build', qty: 1, unit_price: 1000, type: 'fixed' }],
    scope: [],
    vat_rate: 20,
    account_id: undefined,
    created_at: '2027-01-01T09:00:00Z',
    updated_at: '2027-01-02T09:00:00Z',
    sent_at: '2027-01-02T09:00:00Z',
    public_token: 'tok',
    published_at: '2027-01-02T09:00:00Z',
    view_count: 0,
    last_viewed_at: null,
    first_viewed_at: null,
    ...over,
  }
}

function rows(quotes: QuoteForList[], acceptances: QuoteListAcceptance[] = []) {
  return buildQuoteRows({
    quotes,
    acceptances,
    events: [],
    names: new Map(quotes.map((x) => [x.id, { client: `Client ${x.id}`, sub: null }])),
    invoices: new Map(),
    today: TODAY,
  })
}

describe('quoteStageOf', () => {
  it('folds statuses into five stages and expires sent quotes past their date', () => {
    expect(quoteStageOf({ status: 'review', valid_until: '2027-01-01' }, TODAY)).toBe('draft')
    expect(quoteStageOf({ status: 'sent', valid_until: '2027-01-19' }, TODAY)).toBe('expired')
    expect(quoteStageOf({ status: 'sent', valid_until: '2027-01-20' }, TODAY)).toBe('open')
    expect(quoteStageOf({ status: 'converted', valid_until: '2027-01-01' }, TODAY)).toBe('accepted')
    expect(quoteStageOf({ status: 'rejected', valid_until: undefined }, TODAY)).toBe('declined')
  })
})

describe('quoteValues', () => {
  it('counts optional items at their default and reports the full price separately', () => {
    const v = quoteValues({
      vat_rate: 0,
      scope: [],
      line_items: [
        { id: 'a', description: 'Core', qty: 1, unit_price: 100, type: 'fixed' },
        { id: 'b', description: 'Extra', qty: 1, unit_price: 50, type: 'fixed', optional: true, default_selected: false },
      ],
    })
    expect(v).toEqual({ value: 100, monthly: 0, maxValue: 150, hasOptional: true })
  })
})

describe('buildQuoteRows', () => {
  it('labels open quotes by views and flags ones about to expire', () => {
    const [row] = rows([q({ id: 'a', view_count: 2, valid_until: '2027-01-23' })])
    expect(row.stage).toBe('open')
    expect(row.statusLabel).toBe('Viewed')
    expect(row.validNote).toBe('in 3 days')
    expect(row.validTone).toBe('soon')
    expect(row.value).toBe(1200)
  })

  it('uses the accepted total once accepted', () => {
    const [row] = rows([q({ id: 'a', status: 'accepted' })], [{ quote_id: 'a', signer_name: 'Ann', accepted_at: '2027-01-10T10:00:00Z', total: 600, manual: false }])
    expect(row.value).toBe(600)
    expect(row.statusLabel).toBe('Accepted 10 Jan')
    expect(row.activity).toBe('Accepted online by Ann')
  })
})

describe('buildQuoteKpis', () => {
  it('sums open value, expiring soon and win rate over 90 days', () => {
    const r = rows(
      [
        q({ id: 'a', valid_until: '2027-01-25', view_count: 1 }),
        q({ id: 'b', valid_until: '2027-03-01' }),
        q({ id: 'c', status: 'accepted' }),
        q({ id: 'd', status: 'declined', updated_at: '2027-01-15T00:00:00Z' }),
        q({ id: 'e', status: 'draft' }),
      ],
      [{ quote_id: 'c', signer_name: 'Ann', accepted_at: '2027-01-10T10:00:00Z', total: 500, manual: true }]
    )
    const k = buildQuoteKpis(r, TODAY)
    expect(k.open).toEqual([{ currency: 'GBP', amount: 2400 }])
    expect(k.openCount).toBe(2)
    expect(k.openViewed).toBe(1)
    expect(k.expiringCount).toBe(1)
    expect(k.soonestDays).toBe(5)
    expect(k.won90).toEqual([{ currency: 'GBP', amount: 500 }])
    expect(k.winRate).toBe(50)
  })
})

describe('archived quotes', () => {
  it('flags archived rows and which ones can be deleted', () => {
    const [live, filed, won] = rows([
      q({ id: 'a' }),
      q({ id: 'b', archived_at: '2027-01-10T09:00:00Z' }),
      q({ id: 'c', status: 'accepted' }),
    ])
    expect(live.archived).toBe(false)
    expect(filed.archived).toBe(true)
    expect(live.deleteBlocked).toBeNull()
    expect(won.deleteBlocked).toBe('Accepted quotes can be archived, not deleted')
  })

  it('leaves archived quotes out of awaiting reply but keeps archived wins', () => {
    const list = rows(
      [
        q({ id: 'a' }),
        q({ id: 'b', archived_at: '2027-01-10T09:00:00Z' }),
        q({ id: 'c', status: 'accepted', archived_at: '2027-01-10T09:00:00Z' }),
      ],
      [{ quote_id: 'c', signer_name: 'Sam', accepted_at: '2027-01-05T10:00:00Z', total: 1200, manual: false }]
    )
    const kpis = buildQuoteKpis(list, TODAY)
    expect(kpis.openCount).toBe(1)
    expect(kpis.won90Count).toBe(1)
  })
})

describe('monthly-only quotes', () => {
  const monthlyLine = { id: 'm', description: 'SEO and maintenance', qty: 1, unit_price: 75, type: 'fixed' as const, billing: 'monthly' as const }

  it('carries the monthly fee alongside a zero one-off value', () => {
    const [row] = rows([q({ id: 'm1', vat_rate: 0, line_items: [monthlyLine] })])
    expect(row.value).toBe(0)
    expect(row.monthly).toBe(75)
  })

  it('keeps monthly fees out of the one-off KPI amounts', () => {
    const r = rows([
      q({ id: 'm1', vat_rate: 0, line_items: [monthlyLine] }),
      q({ id: 'b1', vat_rate: 0, line_items: [{ id: 'l1', description: 'Build', qty: 1, unit_price: 1000, type: 'fixed' }, monthlyLine] }),
    ])
    const k = buildQuoteKpis(r, TODAY)
    expect(k.open).toEqual([{ currency: 'GBP', amount: 1000 }])
    expect(k.openMonthly).toEqual([{ currency: 'GBP', amount: 150 }])
    expect(k.openCount).toBe(2)
  })

  it('uses the accepted selection for the agreed monthly fee', () => {
    const [row] = rows(
      [q({ id: 'm2', status: 'accepted', vat_rate: 20, line_items: [monthlyLine] })],
      [{ quote_id: 'm2', signer_name: 'Lee', accepted_at: '2027-01-10T10:00:00Z', total: 0, manual: false, selected_line_item_ids: ['m'] }]
    )
    expect(row.value).toBe(0)
    expect(row.monthly).toBe(90)
  })
})
