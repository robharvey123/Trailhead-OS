import { describe, expect, it } from 'vitest'
import { calculateTotals, roundMoney, type LineItem } from '@/lib/types'

let n = 0
const line = (qty: number, unit_price: number): LineItem => ({ id: `l${++n}`, description: 'x', qty, unit_price })

describe('roundMoney', () => {
  it('rounds half up to pence without float drift', () => {
    expect(roundMoney(1.005)).toBe(1.01)
    expect(roundMoney(0.1 + 0.2)).toBe(0.3)
    expect(roundMoney(2.675)).toBe(2.68)
    expect(roundMoney(-1.234)).toBe(-1.23)
  })
})

describe('calculateTotals', () => {
  it('adds 20% VAT on the subtotal', () => {
    expect(calculateTotals([line(2, 500), line(1, 250)], 20)).toEqual({ subtotal: 1250, vat_amount: 250, total: 1500 })
  })

  it('rounds each line before summing, like the PDF and Stripe do', () => {
    // 3 x 33.333 = 99.999 -> 100.00 per line
    expect(calculateTotals([line(3, 33.333), line(3, 33.333)], 0)).toEqual({ subtotal: 200, vat_amount: 0, total: 200 })
  })

  it('rounds VAT to the penny', () => {
    const t = calculateTotals([line(1, 10.01)], 20)
    expect(t.vat_amount).toBe(2)
    expect(t.total).toBe(12.01)
  })

  it('handles fractional hours at a day rate', () => {
    expect(calculateTotals([line(7.5, 85)], 20)).toEqual({ subtotal: 637.5, vat_amount: 127.5, total: 765 })
  })

  it('treats bad numbers as zero instead of NaN', () => {
    const t = calculateTotals([line(Number.NaN, 100), line(2, Number.POSITIVE_INFINITY), line(1, 50)], Number.NaN)
    expect(t).toEqual({ subtotal: 50, vat_amount: 0, total: 50 })
  })

  it('supports credit lines', () => {
    expect(calculateTotals([line(1, 1000), line(1, -100)], 20)).toEqual({ subtotal: 900, vat_amount: 180, total: 1080 })
  })

  it('is zero for no lines', () => {
    expect(calculateTotals([], 20)).toEqual({ subtotal: 0, vat_amount: 0, total: 0 })
  })
})
