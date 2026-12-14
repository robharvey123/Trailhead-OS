// Pure mapping from Stripe balance transactions to bank_transactions rows.
// No IO.
//
// The Stripe balance is a bank account in Books, one per currency, exactly
// like PayPal:
//   - A card payment: the gross goes in, Stripe's fee is the line's fee, which
//     posts Dr 6800 Bank charges, Cr the Stripe account.
//   - Payouts to the bank are internal: they post through 1290 Transfers
//     between own accounts, and the matching Revolut line is explained to 1290
//     so the pair nets to nil.
//   - Refunds and disputes go out as ordinary lines to explain.
//   - Stripe's own charges (Radar, billing, FX) go to bank charges.

export const STRIPE_PROVIDER = 'stripe'

/** The parts of a balance transaction we use, with its source charge expanded where there is one. */
export interface StripeBalanceTxn {
  id: string
  type: string
  reporting_category?: string | null
  amount: number
  fee: number
  net?: number
  currency: string
  created: number
  available_on?: number | null
  status?: string | null
  description?: string | null
  source?:
    | string
    | {
        id: string
        object?: string
        payment_intent?: string | { id: string } | null
        description?: string | null
        statement_descriptor?: string | null
        billing_details?: { name?: string | null; email?: string | null } | null
        metadata?: Record<string, string> | null
      }
    | null
}

export interface StripeBankRow {
  provider: 'stripe'
  external_id: string
  leg_id: string
  account_external_id: string
  type: string
  state: string
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  bill_amount: null
  bill_currency: null
  description: string | null
  reference: string | null
  merchant_name: string | null
  merchant_category_code: string | null
  counterparty_type: string | null
  internal: boolean
  occurred_at: string
  completed_at: string | null
  suggested_account_code: string | null
  raw: StripeBalanceTxn
}

/** bank_accounts.external_id for a Stripe currency balance. */
export function stripeAccountId(currency: string): string {
  return `stripe:${currency.toUpperCase()}`
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Stripe balance transaction type to our line type, and whether it is a move between own accounts. */
export function classifyStripeType(type: string): { type: string; internal: boolean } {
  switch (type) {
    case 'charge':
    case 'payment':
      return { type: 'card_payment', internal: false }
    case 'refund':
    case 'payment_refund':
    case 'refund_failure':
    case 'payment_failure_refund':
      return { type: 'refund', internal: false }
    case 'payout':
      return { type: 'withdrawal', internal: true }
    case 'payout_cancel':
    case 'payout_failure':
      // A payout that came back: money returns to the balance from the bank.
      return { type: 'bank_deposit', internal: true }
    case 'topup':
    case 'topup_reversal':
      return { type: 'bank_deposit', internal: true }
    case 'stripe_fee':
    case 'stripe_fx_fee':
    case 'tax_fee':
      return { type: 'fee', internal: false }
    case 'adjustment':
    case 'payment_reversal':
      return { type: 'adjustment', internal: false }
    default:
      return { type: 'other', internal: false }
  }
}

export function paymentIntentOf(txn: StripeBalanceTxn): string | null {
  const src = txn.source
  if (!src || typeof src === 'string') return null
  const pi = src.payment_intent
  if (!pi) return null
  return typeof pi === 'string' ? pi : pi.id
}

/** One bank_transactions row, or null for rows that carry no money. */
export function normaliseStripeTxn(txn: StripeBalanceTxn): StripeBankRow | null {
  if (!txn.id || !txn.currency || !Number.isFinite(txn.amount)) return null
  if (txn.amount === 0 && !(txn.fee > 0)) return null

  const { type, internal } = classifyStripeType(txn.type)
  const currency = txn.currency.toUpperCase()
  // Stripe amounts are signed minor units; a standalone fee row carries its
  // money as the amount (negative), not as a fee.
  let value = txn.amount / 100
  let fee = type === 'fee' ? 0 : round2(Math.abs(txn.fee ?? 0) / 100)
  if (type === 'fee' && value === 0) value = -Math.abs(txn.fee) / 100
  const direction: 'in' | 'out' = value >= 0 ? 'in' : 'out'
  // A refund's fee (rare, partial fee returns) is kept off the line.
  if (direction === 'out' && type !== 'card_payment') fee = 0

  const src = txn.source && typeof txn.source !== 'string' ? txn.source : null
  const payer = src?.billing_details?.name?.trim() || null
  const invoiceNumber = src?.metadata?.invoice_number?.trim() || null
  const subject = src?.description?.trim() || txn.description?.trim() || null
  const description =
    type === 'withdrawal'
      ? 'Stripe payout to bank'
      : type === 'bank_deposit'
        ? txn.type === 'topup'
          ? 'Money added to Stripe from bank'
          : 'Stripe payout returned'
        : type === 'fee'
          ? subject || 'Stripe fee'
          : type === 'refund'
            ? subject ? `Refund: ${subject}` : 'Stripe refund'
            : subject || payer || 'Stripe payment'
  const occurred = new Date(txn.created * 1000).toISOString()
  // Pending only means Stripe has not released the money for payout yet: the payment itself is done.
  const state = 'completed'

  return {
    provider: STRIPE_PROVIDER,
    external_id: txn.id,
    leg_id: 'stripe',
    account_external_id: stripeAccountId(currency),
    type,
    state,
    direction,
    amount: round2(Math.abs(value)),
    fee,
    currency,
    bill_amount: null,
    bill_currency: null,
    description,
    reference: invoiceNumber || paymentIntentOf(txn) || (src?.id ?? null),
    merchant_name: internal ? null : payer,
    merchant_category_code: null,
    counterparty_type: src ? 'stripe' : null,
    internal,
    occurred_at: occurred,
    completed_at: occurred,
    suggested_account_code: direction === 'out' && !internal && type === 'fee' ? '6800' : null,
    raw: txn,
  }
}

/**
 * The bank line on the other side of a Stripe payout: same amount and
 * currency, opposite direction, mentions Stripe, from the payout day to a
 * week after. Returns the candidate's id or null.
 */
export function findPayoutPair<T extends { id: string; direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string; text: string }>(
  stripeLine: { direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string },
  candidates: T[],
  taken: Set<string> = new Set()
): string | null {
  const start = new Date(stripeLine.occurred_at).getTime() - 86400000
  const end = start + 8 * 86400000
  const want = stripeLine.direction === 'out' ? 'in' : 'out'
  const match = candidates
    .filter(
      (c) =>
        !taken.has(c.id) &&
        c.direction === want &&
        c.currency === stripeLine.currency &&
        Math.abs(c.amount - stripeLine.amount) < 0.005 &&
        /stripe/i.test(c.text) &&
        new Date(c.occurred_at).getTime() >= start &&
        new Date(c.occurred_at).getTime() <= end
    )
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))[0]
  return match?.id ?? null
}
