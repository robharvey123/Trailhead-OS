// Defaults for the "How the client can pay" choices on the invoice form. Server only.

import { paypalCheckoutEnabled } from '@/lib/paypal/checkout'
import { paypalConfigured } from '@/lib/paypal/client'
import { cardPaymentsDefault } from '@/lib/revolut/card-links'
import { merchantConfigured } from '@/lib/revolut/merchant'

export interface InvoicePaymentDefaults {
  cardConfigured: boolean
  cardDefault: boolean
  paypalConfigured: boolean
  paypalDefault: boolean
}

export async function invoicePaymentDefaults(): Promise<InvoicePaymentDefaults> {
  const cardReady = merchantConfigured()
  const paypalReady = paypalConfigured()
  const [cardDefault, paypalDefault] = await Promise.all([
    cardReady ? cardPaymentsDefault().catch(() => true) : Promise.resolve(false),
    paypalReady ? paypalCheckoutEnabled().catch(() => false) : Promise.resolve(false),
  ])
  return { cardConfigured: cardReady, cardDefault, paypalConfigured: paypalReady, paypalDefault }
}
