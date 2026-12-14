// How the email and PDF describe the ways to pay online. Pure, no IO.
// Order is always bank transfer, then card, then PayPal.

export interface PaymentWordingInput {
  bankTransfer: boolean
  card: boolean
  /** Stripe adds Apple Pay and Google Pay to card. */
  cardProvider?: 'stripe' | 'revolut' | null
  paypal: boolean
}

/** "card, Apple Pay, Google Pay or PayPal", or null when nothing but bank transfer is offered online. */
export function onlineMethods(input: Omit<PaymentWordingInput, 'bankTransfer'>): string | null {
  const items: string[] = []
  if (input.card) items.push(...(input.cardProvider === 'stripe' ? ['card', 'Apple Pay', 'Google Pay'] : ['card']))
  if (input.paypal) items.push('PayPal')
  if (items.length === 0) return null
  if (items.length === 1) return items[0]
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

/** One sentence for the pay box on the PDF and under the email button. */
export function payOnlineSentence(input: PaymentWordingInput): string {
  const alts = onlineMethods(input)
  if (!input.bankTransfer) return alts ? `Pay securely by ${alts}.` : 'Pay securely online.'
  return alts ? `Bank transfer details with copy buttons, or pay by ${alts}.` : 'Bank transfer details with copy buttons.'
}
