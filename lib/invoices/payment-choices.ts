// Pure helpers for an invoice's payment choices. No IO.

export function resolveBankTransfer(offered: boolean | null | undefined, card: boolean, paypal: boolean): boolean {
  return offered !== false || (!card && !paypal)
}

/**
 * Read the three choices from an invoice create or update body. Only keys
 * that were sent come back, so saving works before the migration is run.
 */
export function parsePaymentChoices(body: Record<string, unknown>): Record<string, boolean | null> {
  const out: Record<string, boolean | null> = {}
  for (const key of ['card_payment_override', 'paypal_payment_override'] as const) {
    if (body[key] === true || body[key] === false || body[key] === null) out[key] = body[key] as boolean | null
  }
  if (body.bank_transfer_offered === true || body.bank_transfer_offered === false) out.bank_transfer_offered = body.bank_transfer_offered
  return out
}
