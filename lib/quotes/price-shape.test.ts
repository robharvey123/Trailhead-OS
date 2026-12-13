import { describe, expect, it } from 'vitest'
import { minimumTermNote, priceLine, priceShape } from '@/lib/quotes/price-shape'

describe('priceShape', () => {
  it('reads a quote with only monthly lines as monthly', () => {
    expect(priceShape(0, 90)).toBe('monthly')
  })
  it('reads one-off plus monthly as both', () => {
    expect(priceShape(600, 90)).toBe('both')
  })
  it('reads a quote with no monthly lines as one-off, even at zero', () => {
    expect(priceShape(1200, 0)).toBe('one_off')
    expect(priceShape(0, 0)).toBe('one_off')
  })
})

describe('priceLine', () => {
  it('leads with the monthly fee when there is nothing one-off', () => {
    expect(priceLine(0, 75)).toBe('£75.00 a month')
  })
  it('shows both figures when both exist', () => {
    expect(priceLine(500, 75)).toBe('£500.00 then £75.00 a month')
  })
  it('shows the one-off total alone otherwise', () => {
    expect(priceLine(500, 0)).toBe('£500.00')
  })
})

describe('minimumTermNote', () => {
  it('names a minimum term', () => {
    expect(minimumTermNote(6)).toBe('6 month minimum term')
  })
  it('is null for rolling monthly', () => {
    expect(minimumTermNote(0)).toBeNull()
    expect(minimumTermNote(null)).toBeNull()
    expect(minimumTermNote(undefined)).toBeNull()
  })
})
