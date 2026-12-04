// Pure invoice matching for money received. No IO.
//
// Auto match  : the payment reference names exactly one open invoice in the
//               same currency and the amount does not exceed its balance. A
//               smaller amount is recorded as a part payment.
// Suggestion  : no usable reference, but exactly one open invoice in that
//               currency has this exact balance. Shown for one-click confirm,
//               never recorded automatically.
// Otherwise   : left for manual review.

export interface OpenInvoice {
  id: string
  invoice_number: string
  currency: string
  balance: number
}

export interface IncomingPayment {
  amount: number
  currency: string
  /** Reference plus description: wherever the payer may have typed the invoice number. */
  text: string
}

export type MatchResult =
  | { kind: 'auto'; invoice: OpenInvoice; reason: string }
  | { kind: 'suggest'; invoice: OpenInvoice; reason: string }
  | { kind: 'none'; reason: string }

const TOLERANCE = 0.005

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * Does `text` name this invoice? "TH-0027", "th 0027", "TH0027" and
 * "INV TH-27" all match TH-0027. The digits must not run into other digits, so
 * TH-0027 never matches "TH-00271".
 */
export function referenceNamesInvoice(text: string, invoiceNumber: string): boolean {
  const m = /^([A-Za-z]+)[^A-Za-z0-9]*0*(\d+)$/.exec(invoiceNumber.trim())
  if (!m) {
    const needle = squash(invoiceNumber)
    return needle.length >= 4 && squash(text).includes(needle)
  }
  const [, prefix, digits] = m
  const re = new RegExp(`(?<![A-Z])${prefix.toUpperCase()}[^A-Z0-9]{0,2}0*${digits}(?![0-9])`)
  return re.test(text.toUpperCase())
}

export function matchIncomingPayment(payment: IncomingPayment, openInvoices: OpenInvoice[]): MatchResult {
  const sameCurrency = openInvoices.filter((i) => i.currency.toUpperCase() === payment.currency.toUpperCase() && i.balance > TOLERANCE)

  const named = sameCurrency.filter((i) => referenceNamesInvoice(payment.text, i.invoice_number))
  if (named.length === 1) {
    const invoice = named[0]
    if (payment.amount <= invoice.balance + TOLERANCE) {
      const full = Math.abs(payment.amount - invoice.balance) <= TOLERANCE
      return { kind: 'auto', invoice, reason: full ? 'Reference and amount match' : 'Reference matches, part payment' }
    }
    return { kind: 'suggest', invoice, reason: 'Reference matches but the amount is more than the balance' }
  }
  if (named.length > 1) return { kind: 'none', reason: 'Reference names more than one open invoice' }

  const sameAmount = sameCurrency.filter((i) => Math.abs(i.balance - payment.amount) <= TOLERANCE)
  if (sameAmount.length === 1) {
    return { kind: 'suggest', invoice: sameAmount[0], reason: 'Amount matches one open invoice, no reference' }
  }
  return { kind: 'none', reason: sameAmount.length > 1 ? 'Amount matches more than one open invoice' : 'No open invoice matches' }
}
