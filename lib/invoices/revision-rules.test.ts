import { describe, expect, it } from 'vitest'
import { canReviseInvoice, changedRevisionFields, invoiceNumberLabel } from './revision-rules'

describe('canReviseInvoice', () => {
  it('allows sent or overdue with nothing paid', () => {
    expect(canReviseInvoice('sent', 0)).toBe(true)
    expect(canReviseInvoice('overdue', 0)).toBe(true)
  })
  it('refuses drafts, paid, part paid, cancelled and anything with a payment', () => {
    expect(canReviseInvoice('draft', 0)).toBe(false)
    expect(canReviseInvoice('paid', 100)).toBe(false)
    expect(canReviseInvoice('part_paid', 10)).toBe(false)
    expect(canReviseInvoice('cancelled', 0)).toBe(false)
    expect(canReviseInvoice('sent', 1)).toBe(false)
  })
})

describe('changedRevisionFields', () => {
  const existing = {
    line_items: [{ unit_price: 100, qty: 1, id: 'a', description: 'Work' }],
    vat_rate: 0,
    notes: null,
    due_date: '2026-12-31',
  }
  it('ignores a resave with the same content in another key order', () => {
    expect(
      changedRevisionFields(existing, {
        line_items: [{ id: 'a', description: 'Work', qty: 1, unit_price: 100 }],
        vat_rate: 0,
        notes: '',
        due_date: '2026-12-31',
        status: 'sent',
      })
    ).toEqual([])
  })
  it('spots real changes', () => {
    expect(
      changedRevisionFields(existing, {
        line_items: [{ id: 'a', description: 'Work', qty: 2, unit_price: 100 }],
        due_date: '2027-01-15',
      })
    ).toEqual(['line_items', 'due_date'])
  })
})

describe('invoiceNumberLabel', () => {
  it('adds rev from 2 up', () => {
    expect(invoiceNumberLabel('INV-0012', 1)).toBe('INV-0012')
    expect(invoiceNumberLabel('INV-0012', null)).toBe('INV-0012')
    expect(invoiceNumberLabel('INV-0012', 3)).toBe('INV-0012 rev 3')
  })
})
