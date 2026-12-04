// Pure mapping from Revolut transactions to bank_transactions rows, plus the
// expense category suggestion. No IO.

import type { ExpenseCategory } from '@/lib/types'
import type { RevolutTransaction } from '@/lib/revolut/client'

export interface BankTransactionRow {
  provider: 'revolut'
  external_id: string
  leg_id: string
  account_external_id: string
  type: string
  state: string
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  description: string | null
  reference: string | null
  merchant_name: string | null
  merchant_category_code: string | null
  counterparty_type: string | null
  internal: boolean
  occurred_at: string
  completed_at: string | null
  suggested_category: ExpenseCategory | null
  raw: RevolutTransaction
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * One row per leg. A leg is internal when the money stays inside the business:
 * currency exchanges and transfers between our own accounts. Internal legs are
 * stored (balances reconcile) but never reviewed or counted as in/out.
 */
export function normaliseTransaction(tx: RevolutTransaction): BankTransactionRow[] {
  return (tx.legs ?? []).map((leg) => {
    const internal = tx.type === 'exchange' || leg.counterparty?.account_type === 'self'
    const direction: 'in' | 'out' = leg.amount >= 0 ? 'in' : 'out'
    const mcc = tx.merchant?.category_code ?? null
    return {
      provider: 'revolut',
      external_id: tx.id,
      leg_id: leg.leg_id,
      account_external_id: leg.account_id,
      type: tx.type,
      state: tx.state,
      direction,
      amount: round2(Math.abs(leg.amount)),
      fee: round2(Math.abs(leg.fee ?? 0)),
      currency: leg.currency.toUpperCase(),
      bill_amount: leg.bill_amount != null ? round2(Math.abs(leg.bill_amount)) : null,
      bill_currency: leg.bill_currency?.toUpperCase() ?? null,
      description: leg.description?.trim() || null,
      reference: tx.reference?.trim() || null,
      merchant_name: tx.merchant?.name?.trim() || null,
      merchant_category_code: mcc,
      counterparty_type: leg.counterparty?.account_type ?? null,
      internal,
      occurred_at: tx.created_at,
      completed_at: tx.completed_at ?? null,
      suggested_category:
        direction === 'out' && !internal ? suggestCategory(mcc, tx.merchant?.name ?? leg.description ?? '', tx.type) : null,
      raw: tx,
    }
  })
}

const SOFTWARE_NAMES =
  /\b(github|vercel|supabase|openai|anthropic|claude|google|microsoft|adobe|figma|notion|slack|zoom|canva|resend|stripe|aws|amazon web|cloudflare|namecheap|godaddy|apple\.com|atlassian|linear|framer|ahrefs|elevenlabs|granola|xero|freeagent|dropbox|1password|twilio)\b/i
const TRAVEL_NAMES =
  /\b(uber|bolt|trainline|lner|gwr|tfl|ryanair|easyjet|british airways|wizz|booking\.com|airbnb|hotel|premier inn|travelodge|shell|bp|esso|texaco|parking|ncp|eurostar)\b/i
const MEAL_NAMES = /\b(pret|costa|starbucks|greggs|mcdonald|nando|deliveroo|just eat|uber eats|restaurant|cafe|coffee)\b/i

/**
 * Suggest an expense category from the merchant category code first, then the
 * merchant name. Always a suggestion: the category is confirmed in the feed.
 */
export function suggestCategory(mcc: string | null, name: string, type?: string): ExpenseCategory {
  const code = mcc ? Number(mcc) : NaN
  if (Number.isFinite(code)) {
    // Airlines, car rental, hotels (3000-3999), transport, fuel, lodging, parking, tolls.
    if (
      (code >= 3000 && code <= 3999) ||
      [4011, 4111, 4112, 4121, 4131, 4411, 4511, 4582, 4722, 4784, 4789, 5541, 5542, 7011, 7512, 7523].includes(code)
    ) {
      return 'travel'
    }
    if ([5811, 5812, 5813, 5814, 5462].includes(code)) return 'meals'
    if ([4816, 5734, 5817, 5818, 7372, 7379].includes(code)) return 'software'
    if ([5045, 5044, 5065, 5732, 5946, 5722].includes(code)) return 'equipment'
    if ([5968, 4899].includes(code)) return 'subscriptions'
  }
  // Uber Eats is a meal, not a ride: check meals before travel.
  if (MEAL_NAMES.test(name)) return 'meals'
  if (SOFTWARE_NAMES.test(name)) return 'software'
  if (TRAVEL_NAMES.test(name)) return 'travel'
  if (type === 'fee') return 'other'
  return 'other'
}
