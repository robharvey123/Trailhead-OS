// The AI automation offer, in one place. /studio/ai-automation, /studio, the
// homepage and /llms.txt all read from here, so a price change is one edit.
// The app cost post in blog_posts carries the same prices as text and has to be
// changed alongside this file.

import { brandBookingUrl } from '@/lib/booking/types'
import { appOrigin } from '@/lib/site'

export const AI_AUTOMATION_PATH = '/studio/ai-automation'

/**
 * The free 20-minute call on Rob's booking page (Settings > Booking page). A
 * brand link, so renaming the call in the OS never breaks the buttons.
 */
export const AI_BOOK_CALL_URL = brandBookingUrl(appOrigin(), 'rob', 'studio')

/** For anyone who would rather send a message than book. */
export const AI_REVIEW_CONTACT_PATH = '/contact?track=studio&offer=ai-review'

/** The contact form option an AI automation enquiry arrives under. */
export const AI_AUTOMATION_INTEREST = 'AI automation, Trailhead Studio'

export type OfferTier = {
  name: string
  /** One-off price in pounds. */
  price: number
  /** Monthly fee in pounds, or null where there is none. */
  monthly: number | null
  bestFor: string
  points: string[]
}

const review: OfferTier = {
  name: 'AI process review',
  price: 595,
  monthly: null,
  bestFor: 'Finding out what is worth doing',
  points: [
    'Half a day with you and your team',
    'Every job ranked by hours and pounds saved',
    'Written up within five working days',
  ],
}

const firstAutomation: OfferTier = {
  name: 'First automation',
  price: 1950,
  monthly: 195,
  bestFor: 'One job that costs you hours every week',
  points: [
    'One process, live in two weeks',
    'Connected to the tools you already use',
    'One hour of changes a month',
  ],
}

const businessApp: OfferTier = {
  name: 'Business app',
  price: 5950,
  monthly: 395,
  bestFor: 'One system for the whole team',
  points: [
    'Up to three automated processes',
    'Replaces the spreadsheets and WhatsApp groups',
    'Two hours of changes a month',
  ],
}

const fullRollout: OfferTier = {
  name: 'Full rollout',
  price: 11950,
  monthly: 695,
  bestFor: 'Replacing your main software',
  points: [
    'Up to eight automated processes',
    'Staff training included',
    'Four hours of changes a month, including one planned improvement',
  ],
}

export const AI_OFFER = { review, firstAutomation, businessApp, fullRollout }
export const AI_OFFER_TIERS: OfferTier[] = [review, firstAutomation, businessApp, fullRollout]

export const EXTRA_PROCESS_PRICE = 1250
export const CUSTOM_PLATFORM_FROM = 15000

export function pounds(amount: number): string {
  return `£${amount.toLocaleString('en-GB')}`
}

/** "£1,950 plus £195 a month", or just the price where there is no monthly. */
export function offerPrice(tier: OfferTier): string {
  return tier.monthly === null
    ? pounds(tier.price)
    : `${pounds(tier.price)} plus ${pounds(tier.monthly)} a month`
}

/** What a business app is worth against what it costs, for the worked example. */
export function workedExample() {
  const hoursPerWeek = 20
  const hourlyCost = 15
  const weeks = 48
  const annualRunning = (businessApp.monthly ?? 0) * 12
  return {
    hoursPerWeek,
    hourlyCost,
    weeks,
    hoursPerYear: hoursPerWeek * weeks,
    valuePerYear: hoursPerWeek * weeks * hourlyCost,
    yearOneCost: businessApp.price + annualRunning,
    laterYearCost: annualRunning,
  }
}
