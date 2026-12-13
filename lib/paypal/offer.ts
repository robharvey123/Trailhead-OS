// When PayPal checkout is offered. Pure, no IO.

/** Currencies PayPal accepts for checkout that we invoice in. */
const SUPPORTED = new Set(['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'CHF', 'DKK', 'NOK', 'SEK', 'PLN', 'CZK', 'NZD', 'HKD', 'SGD', 'JPY'])

export function paypalSupportsCurrency(currency: string): boolean {
  return SUPPORTED.has(currency.toUpperCase())
}

/**
 * Whether PayPal is offered for an invoice. Needs the keys, the switch on and a
 * supported currency. In sandbox only a signed-in OS user sees it, so a client
 * can never land on a test checkout.
 */
export function resolvePayPalOffer(input: {
  configured: boolean
  enabled: boolean
  sandbox: boolean
  currency: string
  viewerSignedIn: boolean
  /** The invoice's own choice; null follows the Settings switch. */
  override?: boolean | null
}): boolean {
  if (!input.configured) return false
  if (!(input.override ?? input.enabled)) return false
  if (!paypalSupportsCurrency(input.currency)) return false
  if (input.sandbox && !input.viewerSignedIn) return false
  return true
}

