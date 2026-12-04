import { describe, expect, it } from 'vitest'
import { buildInvoiceRows, buildKpis, sortCurrencies, stageOf, type ListPayment } from '@/lib/invoices/list'
import type { Invoice } from '@/lib/types'

const TODAY = '2027-01-20'

function inv(over: Partial<Invoice> & { id: string }): Invoice {
  return {
    invoice_number: `TH-${over.id}`,
    status: 'sent',
    issue_date: '2027-01-01',
    due_date: '2027-01-31',
    line_items: [{ id: 'l1', description: 'Work', qty: 1, unit_price: 100 }],
    vat_rate: 20,
    currency: 'GBP',
    contact_id: null,
    account_id: null,
    workstream_id: null,
    notes: null,
    created_at: '2027-01-01T09:00:00Z',
    ...over,
  } as Invoice
}

const names = (ids: string[]) => new Map(ids.map((id) => [id, { client: `Client ${id}`, sub: null, email: null }]))

describe('stageOf', () => {
  it('derives overdue from the due date and paid from the balance', () => {
    expect(stageOf({ status: 'sent', due_date: '2027-01-10' }, 120, TODAY)).toBe('overdue')
    expect(stageOf({ status: 'sent', due_date: '2027-01-31' }, 120, TODAY)).toBe('awaiting')
    expect(stageOf({ status: 'part_paid', due_date: '2027-01-31' }, 0, TODAY)).toBe('paid')
    expect(stageOf({ status: 'draft', due_date: '2027-01-10' }, 120, TODAY)).toBe('draft')
    expect(stageOf({ status: 'cancelled', due_date: '2027-01-10' }, 120, TODAY)).toBe('cancelled')
  })
})

describe('buildInvoiceRows', () => {
  it('shows the balance and a single status label', () => {
    const invoices = [inv({ id: 'a', due_date: '2027-01-15' })]
    const payments: ListPayment[] = [{ invoice_id: 'a', amount: 20, currency: 'GBP', paid_on: '2027-01-12', method: 'bank_transfer' }]
    const [row] = buildInvoiceRows({ invoices, payments, events: [], names: names(['a']), today: TODAY })
    expect(row.total).toBe(120)
    expect(row.balance).toBe(100)
    expect(row.stage).toBe('overdue')
    expect(row.statusLabel).toBe('Overdue, part paid')
    expect(row.dueNote).toBe('5 days late')
    expect(row.dueTone).toBe('late')
    expect(row.client).toBe('Client a')
  })

  it('gives a GBP equivalent only for foreign invoices', () => {
    const invoices = [inv({ id: 'u', currency: 'USD', fx_rate_to_gbp: 0.8 }), inv({ id: 'g' })]
    const rows = buildInvoiceRows({ invoices, payments: [], events: [], names: names(['u', 'g']), today: TODAY })
    expect(rows[0].gbpEquivalent).toBe(96)
    expect(rows[1].gbpEquivalent).toBeNull()
  })
})

describe('buildKpis', () => {
  it('never adds money across currencies', () => {
    const invoices = [
      inv({ id: 'a' }),
      inv({ id: 'b', due_date: '2027-01-05' }),
      inv({ id: 'u', currency: 'USD', fx_rate_to_gbp: 0.8 }),
      inv({ id: 'd', status: 'draft' }),
    ]
    const rows = buildInvoiceRows({ invoices, payments: [], events: [], names: names(['a', 'b', 'u', 'd']), today: TODAY })
    const k = buildKpis({ invoices, rows, payments: [], today: TODAY })
    expect(k.outstanding).toEqual([
      { currency: 'GBP', amount: 240 },
      { currency: 'USD', amount: 120 },
    ])
    expect(k.outstandingGbp).toBe(336)
    expect(k.outstandingCount).toBe(3)
    expect(k.overdue).toEqual([{ currency: 'GBP', amount: 120 }])
    expect(k.oldestOverdueDays).toBe(15)
  })

  it('averages days to pay over settled invoices', () => {
    const invoices = [inv({ id: 'p', status: 'paid' })]
    const payments: ListPayment[] = [{ invoice_id: 'p', amount: 120, currency: 'GBP', paid_on: '2027-01-11', method: 'card' }]
    const rows = buildInvoiceRows({ invoices, payments, events: [], names: names(['p']), today: TODAY })
    const k = buildKpis({ invoices, rows, payments, today: TODAY })
    expect(k.avgDaysToPay).toBe(10)
    expect(k.paid90).toEqual([{ currency: 'GBP', amount: 120 }])
    expect(rows[0].statusLabel).toBe('Paid 11 Jan')
  })
})

describe('sortCurrencies', () => {
  it('puts GBP first and drops zeroes', () => {
    expect(sortCurrencies(new Map([['USD', 5], ['EUR', 0], ['GBP', 1]]))).toEqual([
      { currency: 'GBP', amount: 1 },
      { currency: 'USD', amount: 5 },
    ])
  })
})
