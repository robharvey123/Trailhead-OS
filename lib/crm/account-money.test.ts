import { describe, expect, it } from 'vitest'
import { buildAccountMoney, type MoneyInvoiceInput } from './account-money'

const inv = (o: Partial<MoneyInvoiceInput>): MoneyInvoiceInput => ({
  id: 'i1',
  invoice_number: 'TH-1',
  status: 'sent',
  issue_date: '2026-11-01',
  due_date: '2026-11-15',
  currency: 'GBP',
  fx_rate_to_gbp: 1,
  line_items: [{ id: 'l', description: 'Work', qty: 1, unit_price: 1000 }],
  vat_rate: 20,
  ...o,
})

describe('buildAccountMoney', () => {
  it('counts net income on issued invoices only, and money received and owed', () => {
    const m = buildAccountMoney({
      invoices: [
        inv({ id: 'a', status: 'paid', issue_date: '2026-09-10' }),
        inv({ id: 'b', status: 'sent', due_date: '2026-12-01' }),
        inv({ id: 'c', status: 'draft' }),
        inv({ id: 'd', status: 'cancelled' }),
      ],
      payments: [{ invoice_id: 'a', amount: 1200, paid_on: '2026-09-20' }],
      expenses: [],
      bills: [],
      today: '2026-12-16',
    })
    expect(m.income).toBe(2000)
    expect(m.received).toBe(1200)
    expect(m.outstanding).toBe(1200)
    expect(m.overdue).toBe(1200)
    expect(m.drafted).toBe(1000)
    expect(m.invoices.map((r) => [r.id, r.statusLabel])).toEqual([['b', 'Overdue'], ['c', 'Draft'], ['d', 'Cancelled'], ['a', 'Paid']])
    expect(m.invoices.find((r) => r.id === 'b')?.stage).toBe('overdue')
  })

  it('takes VAT out of costs, converts bills, skips void bills and foreign expenses', () => {
    const m = buildAccountMoney({
      invoices: [inv({ status: 'paid' })],
      payments: [],
      expenses: [
        { id: 'e1', date: '2026-11-02', amount: 120, currency: 'GBP', vat_code: 'standard', vat_amount: null },
        { id: 'e2', date: '2026-11-02', amount: 50, currency: 'GBP', vat_code: null, vat_amount: null },
        { id: 'e3', date: '2026-11-02', amount: 99, currency: 'EUR', vat_code: null, vat_amount: null },
      ],
      bills: [
        { id: 'b1', issue_date: '2026-11-03', net: 100, currency: 'USD', fx_rate_to_gbp: 0.8, void: false },
        { id: 'b2', issue_date: '2026-11-03', net: 500, currency: 'GBP', fx_rate_to_gbp: 1, void: true },
      ],
      today: '2026-12-16',
    })
    expect(m.expenseCosts).toBe(150)
    expect(m.billCosts).toBe(80)
    expect(m.costs).toBe(230)
    expect(m.profit).toBe(770)
    expect(m.margin).toBeCloseTo(0.77)
    expect(m.unconvertedExpenses).toBe(1)
  })

  it('builds a running total by month up to today', () => {
    const m = buildAccountMoney({
      invoices: [
        inv({ id: 'a', status: 'paid', issue_date: '2026-09-10' }),
        inv({ id: 'b', status: 'paid', issue_date: '2026-11-10', fx_rate_to_gbp: 0.5, currency: 'EUR' }),
      ],
      payments: [],
      expenses: [],
      bills: [],
      today: '2026-12-16',
    })
    expect(m.series.map((p) => [p.month, p.cumulative])).toEqual([
      ['2026-09', 1000],
      ['2026-10', 1000],
      ['2026-11', 1500],
      ['2026-12', 1500],
    ])
    expect(m.margin).toBe(1)
  })

  it('has no margin with no income', () => {
    const m = buildAccountMoney({ invoices: [], payments: [], expenses: [], bills: [], today: '2026-12-16' })
    expect(m.margin).toBeNull()
    expect(m.series).toEqual([])
  })
})
