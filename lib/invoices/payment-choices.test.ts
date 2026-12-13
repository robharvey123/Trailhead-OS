import { describe, expect, it } from 'vitest'
import { parsePaymentChoices, resolveBankTransfer } from './payment-choices'

describe('resolveBankTransfer', () => {
  it('is on unless turned off', () => {
    expect(resolveBankTransfer(undefined, false, false)).toBe(true)
    expect(resolveBankTransfer(null, true, true)).toBe(true)
    expect(resolveBankTransfer(true, true, false)).toBe(true)
  })
  it('turns off only when card or PayPal is available', () => {
    expect(resolveBankTransfer(false, true, false)).toBe(false)
    expect(resolveBankTransfer(false, false, true)).toBe(false)
    expect(resolveBankTransfer(false, false, false)).toBe(true)
  })
})

describe('parsePaymentChoices', () => {
  it('returns only keys that were sent', () => {
    expect(parsePaymentChoices({ notes: 'x' })).toEqual({})
    expect(parsePaymentChoices({ card_payment_override: null, paypal_payment_override: true, bank_transfer_offered: false })).toEqual({
      card_payment_override: null,
      paypal_payment_override: true,
      bank_transfer_offered: false,
    })
  })
  it('ignores junk values', () => {
    expect(parsePaymentChoices({ card_payment_override: 'yes', bank_transfer_offered: null })).toEqual({})
  })
})
