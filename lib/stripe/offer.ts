// Which card processor an invoice uses, and Stripe money helpers. Pure, no IO.
//
// Stripe is the card processor once it is set up. Revolut card checkout stays
// as the fallback: while Stripe runs on test keys, or before its client switch
// is on, clients keep whatever they had (Revolut card, if that is set up) and
// only a signed-in OS user is sent to Stripe, so a client can never land on a
// test checkout.

export type CardProvider = 'stripe' | 'revolut'

/** Mode from the secret key: sk_live_/rk_live_ is live, sk_test_/rk_test_ is test. */
export function stripeModeFromKey(key: string | undefined | null): 'live' | 'test' | null {
  const k = (key ?? '').trim()
  if (!k) return null
  if (/^(sk|rk)_live_/.test(k)) return 'live'
  if (/^(sk|rk)_test_/.test(k)) return 'test'
  return null
}

/** Currencies Stripe charges in that we invoice in. All two-decimal. */
const SUPPORTED = new Set(['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'CHF', 'DKK', 'NOK', 'SEK', 'PLN', 'CZK', 'NZD', 'HKD', 'SGD', 'AED', 'ZAR'])

export function stripeSupportsCurrency(currency: string): boolean {
  return SUPPORTED.has(currency.toUpperCase())
}

/** Pounds to pence (or the minor unit of any supported two-decimal currency). */
export function toMinor(amount: number): number {
  return Math.round(amount * 100)
}

export function fromMinor(minor: number): number {
  return Math.round(minor) / 100
}

/**
 * The card processor for one invoice and one viewer, or null for no card.
 *
 * - cardWanted: the invoice's own Card choice, or else the Settings default.
 * - Stripe goes to clients only with live keys and the client switch on. A
 *   signed-in OS user always gets Stripe when it is set up, to test it.
 * - Otherwise Revolut, if its merchant key is set.
 */
export function resolveCardProvider(input: {
  cardWanted: boolean
  currency: string
  viewerSignedIn: boolean
  stripeMode: 'live' | 'test' | null
  stripeClientSwitch: boolean
  revolutConfigured: boolean
}): CardProvider | null {
  if (!input.cardWanted) return null
  const stripeHere = input.stripeMode !== null && stripeSupportsCurrency(input.currency)
  if (stripeHere && (input.viewerSignedIn || (input.stripeMode === 'live' && input.stripeClientSwitch))) return 'stripe'
  if (input.revolutConfigured) return 'revolut'
  return null
}
