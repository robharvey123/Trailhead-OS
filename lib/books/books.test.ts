import { describe, expect, it } from 'vitest'
import {
  inferSaleVatCode,
  isUkCountry,
  lastTwelveMonths,
  periodRange,
  profitAndLoss,
  quarterRange,
  thresholdTracker,
  vatCodeFromRate,
  vatFromGross,
  vatReturn,
  type PurchaseLine,
  type SaleLine,
} from '@/lib/books/books'

const sale = (o: Partial<SaleLine>): SaleLine => ({ date: '2026-10-10', netGbp: 1000, vatGbp: 0, code: 'zero', group: 'Consulting', ...o })
const buy = (o: Partial<PurchaseLine>): PurchaseLine => ({ date: '2026-10-12', grossGbp: 120, vatGbp: 20, code: 'standard', category: 'Travel', ...o })

describe('VAT codes', () => {
  it('reads the UK from common spellings and a blank', () => {
    for (const c of ['UK', 'united kingdom', ' England ', '', null]) expect(isUkCountry(c)).toBe(true)
    expect(isUkCountry('Romania')).toBe(false)
  })
  it('works out a sale treatment from rate and country', () => {
    expect(inferSaleVatCode(20, 'UK')).toBe('standard')
    expect(inferSaleVatCode(5, 'UK')).toBe('reduced')
    expect(inferSaleVatCode(0, null)).toBe('zero')
    expect(inferSaleVatCode(0, 'Sweden')).toBe('outside_scope')
  })
  it('takes VAT out of a gross amount', () => {
    expect(vatFromGross(120, 'standard')).toBe(20)
    expect(vatFromGross(105, 'reduced')).toBe(5)
    expect(vatFromGross(100, 'zero')).toBe(0)
    expect(vatFromGross(100, 'reverse_charge')).toBe(0)
    expect(vatFromGross(100, null)).toBe(0)
  })
  it('maps a Revolut tax rate to a code', () => {
    expect(vatCodeFromRate(20)).toBe('standard')
    expect(vatCodeFromRate(5)).toBe('reduced')
    expect(vatCodeFromRate(0)).toBe('zero')
    expect(vatCodeFromRate(null)).toBeNull()
  })
})

describe('profitAndLoss', () => {
  const sales = [sale({}), sale({ date: '2026-11-02', netGbp: 500, group: 'App development' }), sale({ date: '2025-01-01', netGbp: 9999 })]
  const buys = [buy({}), buy({ date: '2026-11-05', grossGbp: 60, vatGbp: 0, code: null, category: 'Meals' })]
  it('groups income and costs inside the period only', () => {
    const p = profitAndLoss(sales, buys, '2026-10-01', '2026-12-31')
    expect(p.totalIncome).toBe(1500)
    expect(p.income[0]).toEqual({ label: 'Consulting', amount: 1000 })
    expect(p.totalCosts).toBe(180)
    expect(p.profit).toBe(1320)
    expect(p.months).toEqual([
      { month: '2026-10', income: 1000, costs: 120, profit: 880 },
      { month: '2026-11', income: 500, costs: 60, profit: 440 },
    ])
  })
  it('takes reclaimable VAT out of costs once registered', () => {
    expect(profitAndLoss(sales, buys, '2026-10-01', '2026-12-31', { vatRegistered: true }).totalCosts).toBe(160)
  })
})

describe('vatReturn', () => {
  it('fills the boxes', () => {
    const r = vatReturn(
      [sale({ netGbp: 1000, vatGbp: 200, code: 'standard' }), sale({ netGbp: 400, code: 'outside_scope' }), sale({ date: '2026-07-01', netGbp: 5000, vatGbp: 1000, code: 'standard' })],
      [
        buy({}),
        buy({ grossGbp: 50, vatGbp: 0, code: null }),
        buy({ grossGbp: 100, vatGbp: 0, code: 'reverse_charge' }),
        buy({ grossGbp: 30, vatGbp: 0, code: 'outside_scope' }),
      ],
      '2026-10-01',
      '2026-12-31'
    )
    expect(r.box1).toBe(220)
    expect(r.box3).toBe(220)
    expect(r.box4).toBe(40)
    expect(r.box5).toBe(180)
    expect(r.box6).toBe(1500)
    expect(r.box7).toBe(250)
    expect(r.uncodedPurchases).toBe(1)
    expect(r.byCode.find((c) => c.code === 'standard')).toEqual({ code: 'standard', salesNet: 1000, salesVat: 200, purchasesNet: 100, purchasesVat: 20 })
  })
  it('shows a repayment as a negative box 5', () => {
    expect(vatReturn([], [buy({})], '2026-10-01', '2026-12-31').box5).toBe(-20)
  })
})

describe('thresholdTracker', () => {
  it('rolls 12 months of taxable sales and leaves out sales abroad', () => {
    const t = thresholdTracker(
      [
        sale({ date: '2026-01-15', netGbp: 30000 }),
        sale({ date: '2026-12-01', netGbp: 40000, code: 'standard' }),
        sale({ date: '2025-12-20', netGbp: 50000 }),
        sale({ date: '2026-06-01', netGbp: 25000, code: 'outside_scope' }),
      ],
      '2026-12-04'
    )
    expect(t.rolling).toBe(70000)
    expect(t.excluded).toBe(25000)
    expect(t.headroom).toBe(20000)
    expect(t.percent).toBe(78)
    expect(t.level).toBe('watch')
    expect(t.months).toHaveLength(12)
    // November's window still reaches back to December 2025.
    expect(t.months[10]).toEqual({ month: '2026-11', taxable: 0, rolling: 80000 })
  })
  it('flags going over', () => {
    expect(thresholdTracker([sale({ netGbp: 90000.01 })], '2026-12-04').level).toBe('over')
    expect(thresholdTracker([sale({ netGbp: 90000 })], '2026-12-04').level).toBe('close')
  })
})

describe('periods', () => {
  it('lists the last twelve months across a year end', () => {
    const m = lastTwelveMonths('2026-02-10')
    expect(m[0]).toBe('2025-03')
    expect(m[11]).toBe('2026-02')
  })
  it('resolves quarters and will not go into the future', () => {
    expect(quarterRange(undefined, '2026-12-04')).toMatchObject({ key: '2026-Q4', from: '2026-10-01', to: '2026-12-31', prev: '2026-Q3', next: null })
    expect(quarterRange('2026-Q1', '2026-12-04')).toMatchObject({ from: '2026-01-01', to: '2026-03-31', prev: '2025-Q4', next: '2026-Q2' })
    expect(quarterRange('2027-Q2', '2026-12-04').key).toBe('2026-Q4')
    expect(quarterRange('2024-Q1', '2026-12-04').to).toBe('2024-03-31')
  })
  it('resolves named periods', () => {
    expect(periodRange('month', '2026-02-10')).toMatchObject({ from: '2026-02-01', to: '2026-02-28' })
    expect(periodRange(undefined, '2026-12-04')).toMatchObject({ key: '12m', from: '2026-01-01', to: '2026-12-31' })
    expect(periodRange('nonsense', '2026-12-04').key).toBe('12m')
  })
})
