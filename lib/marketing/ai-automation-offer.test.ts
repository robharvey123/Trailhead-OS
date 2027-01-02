import { describe, expect, it } from 'vitest'
import { AI_OFFER, offerPrice, workedExample } from './ai-automation-offer'

describe('AI automation offer', () => {
  it('formats prices with and without a monthly fee', () => {
    expect(offerPrice(AI_OFFER.review)).toBe('£595')
    expect(offerPrice(AI_OFFER.firstAutomation)).toBe('£1,950 plus £195 a month')
  })

  // The page says "about 15 hours a week in year one, and under seven after".
  it('keeps the break-even wording on the page true', () => {
    const sums = workedExample()
    const yearlyValueOfOneWeeklyHour = sums.weeks * sums.hourlyCost
    expect(Math.round(sums.yearOneCost / yearlyValueOfOneWeeklyHour)).toBe(15)
    expect(sums.laterYearCost / yearlyValueOfOneWeeklyHour).toBeLessThan(7)
    expect(sums.valuePerYear).toBe(14400)
  })
})
