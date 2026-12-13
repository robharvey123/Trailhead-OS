// Which ways to pay an invoice offers its client. Server only.
//
// Bank transfer is on unless the invoice turns it off, and even then it comes
// back if neither card nor PayPal is actually available, so a client is never
// left with no way to pay.

import { paypalOfferedForInvoice } from '@/lib/paypal/checkout'
import { cardOfferedForInvoice } from '@/lib/revolut/card-links'
import type { Invoice } from '@/lib/types'
import { resolveBankTransfer } from './payment-choices'

export { parsePaymentChoices, resolveBankTransfer } from './payment-choices'

export interface ClientPaymentOptions {
  bankTransfer: boolean
  card: boolean
  paypal: boolean
}

export async function clientPaymentOptions(
  invoice: Pick<Invoice, 'id' | 'currency' | 'bank_transfer_offered' | 'paypal_payment_override'>,
  opts: { viewerSignedIn?: boolean } = {}
): Promise<ClientPaymentOptions> {
  const [card, paypal] = await Promise.all([
    cardOfferedForInvoice(invoice.id).catch(() => false),
    paypalOfferedForInvoice(invoice.currency ?? 'GBP', Boolean(opts.viewerSignedIn), invoice.paypal_payment_override ?? null).catch(() => false),
  ])
  return { bankTransfer: resolveBankTransfer(invoice.bank_transfer_offered, card, paypal), card, paypal }
}

