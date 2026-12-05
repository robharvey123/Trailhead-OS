import { describe, expect, it } from 'vitest'
import { addMonth, addWorkingDays, dueBillingDates, firstBillingDate, ordinal, periodLabel, raiseOn } from './schedule'

describe('retainer schedule', () => {
  it('finds the first billing date on or after the start', () => {
    expect(firstBillingDate('2027-01-01', 1)).toBe('2027-01-01')
    expect(firstBillingDate('2027-01-02', 1)).toBe('2027-02-01')
    expect(firstBillingDate('2026-12-20', 28)).toBe('2026-12-28')
    expect(firstBillingDate('2026-12-29', 28)).toBe('2027-01-28')
  })

  it('adds a month across the year end', () => {
    expect(addMonth('2026-12-15')).toBe('2027-01-15')
    expect(addMonth('2027-01-28')).toBe('2027-02-28')
  })

  it('skips weekends for working days', () => {
    // Friday 4 Dec 2026 + 5 working days = Friday 11 Dec.
    expect(addWorkingDays('2026-12-04', 5)).toBe('2026-12-11')
    expect(addWorkingDays('2026-12-05', 1)).toBe('2026-12-07')
  })

  it('raises Direct Debit invoices a week ahead and bank transfer on the day', () => {
    expect(raiseOn('2027-01-01', 'direct_debit')).toBe('2026-12-25')
    expect(raiseOn('2027-01-01', 'bank_transfer')).toBe('2027-01-01')
  })

  it('lists owed billing dates and respects the end date and cap', () => {
    expect(dueBillingDates({ nextInvoiceDate: '2027-01-01', endDate: null, method: 'direct_debit', today: '2026-12-24' })).toEqual([])
    expect(dueBillingDates({ nextInvoiceDate: '2027-01-01', endDate: null, method: 'direct_debit', today: '2026-12-25' })).toEqual(['2027-01-01'])
    expect(dueBillingDates({ nextInvoiceDate: '2026-10-01', endDate: '2026-11-30', method: 'bank_transfer', today: '2027-03-01' })).toEqual([
      '2026-10-01',
      '2026-11-01',
    ])
    expect(dueBillingDates({ nextInvoiceDate: '2026-01-01', endDate: null, method: 'bank_transfer', today: '2027-03-01' })).toHaveLength(3)
    expect(dueBillingDates({ nextInvoiceDate: null, endDate: null, method: 'bank_transfer', today: '2027-03-01' })).toEqual([])
  })

  it('labels', () => {
    expect(periodLabel('2027-01-01')).toBe('January 2027')
    expect(ordinal(1)).toBe('1st')
    expect(ordinal(2)).toBe('2nd')
    expect(ordinal(3)).toBe('3rd')
    expect(ordinal(11)).toBe('11th')
    expect(ordinal(22)).toBe('22nd')
  })
})
