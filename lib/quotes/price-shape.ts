import { gbp } from '@/lib/quotes/format'

/**
 * How a quote's price reads to the client. A quote can carry one-off lines,
 * monthly (retainer) lines, or both. A monthly-only quote must lead with the
 * monthly fee: "£0.00 total" next to a £75 a month retainer reads as a mistake.
 *
 * Pure, so every surface (client page, PDF, email, OS list and quote page)
 * applies the same rule.
 */
export type PriceShape = 'one_off' | 'monthly' | 'both'

const EPS = 0.005

export function priceShape(oneOff: number, monthly: number): PriceShape {
  const hasMonthly = monthly > EPS
  if (!hasMonthly) return 'one_off'
  return oneOff > EPS ? 'both' : 'monthly'
}

/** "6 month minimum term", or null for rolling monthly (0, null or unknown). */
export function minimumTermNote(months: number | null | undefined): string | null {
  const n = Number(months)
  if (!Number.isFinite(n) || n <= 0) return null
  return `${Math.round(n)} month minimum term`
}

/** One line for the price: "£500.00", "£75.00 a month" or "£500.00 then £75.00 a month". */
export function priceLine(oneOff: number, monthly: number): string {
  switch (priceShape(oneOff, monthly)) {
    case 'monthly':
      return `${gbp(monthly)} a month`
    case 'both':
      return `${gbp(oneOff)} then ${gbp(monthly)} a month`
    default:
      return gbp(oneOff)
  }
}
