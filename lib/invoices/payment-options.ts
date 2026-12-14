// Which ways to pay an invoice offers its client. Server only.
//
// Order everywhere (client page, email, PDF): bank transfer first, then card
// (Stripe, with Apple Pay and Google Pay; Revolut as the fallback), then
// PayPal. Bank transfer is on unless the invoice turns it off, and even then
// it comes back if neither card nor PayPal is actually available, so a client
// is never left with no way to pay.

import { paypalOfferedForInvoice } from '@/lib/paypal/checkout'
import { cardProviderForInvoice, type CardProvider } from '@/lib/stripe/checkout'
import type { Invoice } from '@/lib/types'
import { resolveBankTransfer } from './payment-choices'

export { parsePaymentChoices, resolveBankTransfer } from './payment-choices'

export interface ClientPaymentOptions {
  bankTransfer: boolean
  card: boolean
  /** Who takes the card: Stripe, or Revolut as the fallback. Null when card is not offered. */
  cardProvider: CardProvider | null
  paypal: boolean
}

export async function clientPaymentOptions(
  invoice: Pick<Invoice, 'id' | 'currency' | 'bank_transfer_offered' | 'paypal_payment_override' | 'card_payment_override'>,
  opts: { viewerSignedIn?: boolean } = {}
): Promise<ClientPaymentOptions> {
  const signedIn = Boolean(opts.viewerSignedIn)
  const [cardProvider, paypal] = await Promise.all([
    cardProviderForInvoice(invoice, signedIn).catch(() => null),
    paypalOfferedForInvoice(invoice.currency ?? 'GBP', signedIn, invoice.paypal_payment_override ?? null).catch(() => false),
  ])
  const card = cardProvider !== null
  return { bankTransfer: resolveBankTransfer(invoice.bank_transfer_offered, card, paypal), card, cardProvider, paypal }
}
