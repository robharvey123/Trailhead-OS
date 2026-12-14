import { describe, expect, it } from 'vitest'
import { buildLedger, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'
import { onlineMethods, payOnlineSentence } from '@/lib/invoices/payment-wording'
import { classifyStripeType, findPayoutPair, normaliseStripeTxn, paymentIntentOf, stripeAccountId, type StripeBalanceTxn } from './normalise'
import { fromMinor, resolveCardProvider, stripeModeFromKey, stripeSupportsCurrency, toMinor } from './offer'

const DEC_10 = Math.floor(Date.parse('2026-12-10T10:00:00Z') / 1000)

function txn(over: Partial<StripeBalanceTxn>): StripeBalanceTxn {
  return { id: 'txn_1', type: 'charge', amount: 50000, fee: 745, currency: 'gbp', created: DEC_10, status: 'available', ...over }
}

describe('stripeModeFromKey', () => {
  it('reads the mode from the key prefix', () => {
    expect(stripeModeFromKey('sk_live_abc')).toBe('live')
    expect(stripeModeFromKey('rk_live_abc')).toBe('live')
    expect(stripeModeFromKey('sk_test_abc')).toBe('test')
    expect(stripeModeFromKey(' sk_test_abc ')).toBe('test')
    expect(stripeModeFromKey('pk_live_abc')).toBeNull()
    expect(stripeModeFromKey('')).toBeNull()
    expect(stripeModeFromKey(undefined)).toBeNull()
  })
})

describe('resolveCardProvider', () => {
  const base = { cardWanted: true, currency: 'GBP', viewerSignedIn: false, stripeMode: 'live' as const, stripeClientSwitch: true, revolutConfigured: true }

  it('sends clients to Stripe once live and switched on', () => {
    expect(resolveCardProvider(base)).toBe('stripe')
  })

  it('keeps clients on Revolut while Stripe is on test keys or not switched on', () => {
    expect(resolveCardProvider({ ...base, stripeMode: 'test' })).toBe('revolut')
    expect(resolveCardProvider({ ...base, stripeClientSwitch: false })).toBe('revolut')
  })

  it('shows no card to clients when Stripe is not live and Revolut is not set up', () => {
    expect(resolveCardProvider({ ...base, stripeMode: 'test', revolutConfigured: false })).toBeNull()
  })

  it('always gives a signed-in user Stripe to test with', () => {
    expect(resolveCardProvider({ ...base, stripeMode: 'test', stripeClientSwitch: false, viewerSignedIn: true })).toBe('stripe')
    expect(resolveCardProvider({ ...base, stripeClientSwitch: false, viewerSignedIn: true })).toBe('stripe')
  })

  it('respects the card choice and the currency', () => {
    expect(resolveCardProvider({ ...base, cardWanted: false })).toBeNull()
    expect(resolveCardProvider({ ...base, currency: 'JPY' })).toBe('revolut')
    expect(resolveCardProvider({ ...base, currency: 'JPY', revolutConfigured: false })).toBeNull()
  })

  it('falls back to Revolut when Stripe is not set up', () => {
    expect(resolveCardProvider({ ...base, stripeMode: null, viewerSignedIn: true })).toBe('revolut')
  })
})

describe('money helpers', () => {
  it('converts to and from minor units without float drift', () => {
    expect(toMinor(1234.56)).toBe(123456)
    expect(toMinor(0.1 + 0.2)).toBe(30)
    expect(fromMinor(123456)).toBe(1234.56)
    expect(stripeSupportsCurrency('eur')).toBe(true)
    expect(stripeSupportsCurrency('JPY')).toBe(false)
  })
})

describe('normaliseStripeTxn', () => {
  it('maps a card payment gross with its fee and the invoice number', () => {
    const row = normaliseStripeTxn(
      txn({
        source: {
          id: 'ch_1',
          object: 'charge',
          payment_intent: 'pi_123',
          description: 'Invoice TH-0031',
          billing_details: { name: 'Acme Ltd' },
          metadata: { invoice_id: 'inv1', invoice_number: 'TH-0031' },
        },
      })
    )
    expect(row).toMatchObject({
      provider: 'stripe',
      external_id: 'txn_1',
      leg_id: 'stripe',
      account_external_id: 'stripe:GBP',
      type: 'card_payment',
      direction: 'in',
      amount: 500,
      fee: 7.45,
      currency: 'GBP',
      state: 'completed',
      internal: false,
      description: 'Invoice TH-0031',
      reference: 'TH-0031',
      merchant_name: 'Acme Ltd',
      suggested_account_code: null,
    })
    expect(row?.occurred_at).toBe('2026-12-10T10:00:00.000Z')
    expect(paymentIntentOf(row!.raw)).toBe('pi_123')
  })

  it('treats a payout as internal money out', () => {
    const row = normaliseStripeTxn(txn({ id: 'txn_po', type: 'payout', amount: -49255, fee: 0, source: 'po_1' }))
    expect(row).toMatchObject({ type: 'withdrawal', internal: true, direction: 'out', amount: 492.55, fee: 0, description: 'Stripe payout to bank', merchant_name: null })
  })

  it('treats a failed payout as internal money back in', () => {
    expect(normaliseStripeTxn(txn({ type: 'payout_failure', amount: 49255, fee: 0 }))).toMatchObject({ type: 'bank_deposit', internal: true, direction: 'in' })
  })

  it('codes Stripe charges to bank charges and keeps the amount as the line', () => {
    const row = normaliseStripeTxn(txn({ type: 'stripe_fee', amount: -200, fee: 0, description: 'Radar for Fraud Teams' }))
    expect(row).toMatchObject({ type: 'fee', amount: 2, fee: 0, direction: 'out', suggested_account_code: '6800', description: 'Radar for Fraud Teams' })
  })

  it('maps a refund as money out to explain', () => {
    const row = normaliseStripeTxn(txn({ type: 'refund', amount: -10000, fee: 0, source: { id: 're_1', description: 'Invoice TH-0031' } }))
    expect(row).toMatchObject({ type: 'refund', direction: 'out', amount: 100, internal: false, description: 'Refund: Invoice TH-0031', suggested_account_code: null })
  })

  it('skips rows with no money', () => {
    expect(normaliseStripeTxn(txn({ amount: 0, fee: 0 }))).toBeNull()
  })

  it('classifies types', () => {
    expect(classifyStripeType('payment').type).toBe('card_payment')
    expect(classifyStripeType('payout').internal).toBe(true)
    expect(classifyStripeType('adjustment').internal).toBe(false)
  })
})

describe('findPayoutPair', () => {
  const payout = { direction: 'out' as const, amount: 492.55, currency: 'GBP', occurred_at: '2026-12-10T10:00:00Z' }
  const cand = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    direction: 'in' as const,
    amount: 492.55,
    currency: 'GBP',
    occurred_at: '2026-12-12T09:00:00Z',
    text: 'STRIPE PAYMENTS UK',
    ...over,
  })

  it('finds the Revolut side of a payout', () => {
    expect(findPayoutPair(payout, [cand('a')])).toBe('a')
  })

  it('needs the amount, direction, currency, a Stripe mention and the window', () => {
    expect(findPayoutPair(payout, [cand('a', { amount: 492.5 })])).toBeNull()
    expect(findPayoutPair(payout, [cand('a', { direction: 'out' })])).toBeNull()
    expect(findPayoutPair(payout, [cand('a', { currency: 'EUR' })])).toBeNull()
    expect(findPayoutPair(payout, [cand('a', { text: 'Acme Ltd' })])).toBeNull()
    expect(findPayoutPair(payout, [cand('a', { occurred_at: '2026-12-20T09:00:00Z' })])).toBeNull()
  })

  it('takes the earliest and never one already paired', () => {
    const list = [cand('late', { occurred_at: '2026-12-13T09:00:00Z' }), cand('early', { occurred_at: '2026-12-11T09:00:00Z' })]
    expect(findPayoutPair(payout, list)).toBe('early')
    expect(findPayoutPair(payout, list, new Set(['early']))).toBe('late')
  })
})

describe('payment wording', () => {
  it('lists the ways to pay in order: card, then PayPal', () => {
    expect(onlineMethods({ card: true, cardProvider: 'stripe', paypal: true })).toBe('card, Apple Pay, Google Pay or PayPal')
    expect(onlineMethods({ card: true, cardProvider: 'revolut', paypal: true })).toBe('card or PayPal')
    expect(onlineMethods({ card: true, cardProvider: 'stripe', paypal: false })).toBe('card, Apple Pay or Google Pay')
    expect(onlineMethods({ card: false, paypal: true })).toBe('PayPal')
    expect(onlineMethods({ card: false, paypal: false })).toBeNull()
  })

  it('leads with bank transfer', () => {
    expect(payOnlineSentence({ bankTransfer: true, card: true, cardProvider: 'stripe', paypal: true })).toBe(
      'Bank transfer details with copy buttons, or pay by card, Apple Pay, Google Pay or PayPal.'
    )
    expect(payOnlineSentence({ bankTransfer: true, card: false, paypal: false })).toBe('Bank transfer details with copy buttons.')
    expect(payOnlineSentence({ bankTransfer: false, card: true, cardProvider: 'stripe', paypal: false })).toBe('Pay securely by card, Apple Pay or Google Pay.')
  })
})

describe('Stripe in the ledger', () => {
  it('books a card payment gross, the fee to bank charges and the payout through transfers', () => {
    const accounts: LedgerAccount[] = [
      ['1100', 'Trade debtors', 'asset', 'debtors', null],
      ['1200', 'Revolut GBP', 'asset', 'bank', 'b-rev'],
      ['1202', 'Stripe GBP', 'asset', 'bank', 'b-st'],
      ['1250', 'Payments not in the bank feed', 'asset', 'current', null],
      ['1290', 'Transfers between own accounts', 'asset', 'current', null],
      ['1299', 'Unknown bank', 'asset', 'bank', null],
      ['2200', 'VAT', 'liability', 'tax', null],
      ['2500', "Director's loan", 'liability', 'loan', null],
      ['3100', 'Retained earnings', 'equity', 'equity', null],
      ['4000', 'Sales', 'income', 'sales', null],
      ['6800', 'Bank charges', 'expense', 'overhead', null],
      ['6900', 'Other', 'expense', 'overhead', null],
      ['6950', 'Currency', 'expense', 'overhead', null],
      ['9999', 'Suspense', 'liability', 'suspense', null],
    ].map(([code, name, type, subtype, bankAccountId]) => ({
      code: code as string,
      name: name as string,
      type: type as LedgerAccount['type'],
      subtype: subtype as string,
      bankAccountId: bankAccountId as string | null,
      system: true,
      archived: false,
    }))
    const bankLine = (over: Record<string, unknown>) => ({
      fee: 0,
      currency: 'GBP',
      billAmount: null,
      billCurrency: null,
      internal: false,
      state: 'completed',
      reviewStatus: 'new',
      ledgerCode: null,
      amountGbp: null,
      ...over,
    })
    const input = {
      accounts,
      bankAccounts: [
        { id: 'b-rev', externalId: 'rev-gbp', currency: 'GBP', balance: 0, name: 'Revolut GBP' },
        { id: 'b-st', externalId: stripeAccountId('GBP'), currency: 'GBP', balance: 0, name: 'Stripe GBP' },
      ],
      invoices: [{ id: 'inv1', number: 'TH-0031', date: '2026-12-01', customer: 'Acme', currency: 'GBP', fxRateToGbp: 1, netGbp: 500, vatGbp: 0 }],
      payments: [{ id: 'p1', invoiceId: 'inv1', date: '2026-12-10', amount: 500, currency: 'GBP', bankTransactionId: 'st-in', method: 'stripe' }],
      expenses: [],
      bankLines: [
        bankLine({ id: 'st-in', accountExternalId: 'stripe:GBP', date: '2026-12-10', direction: 'in', amount: 500, fee: 7.45, reviewStatus: 'matched', description: 'Invoice TH-0031' }),
        bankLine({ id: 'st-out', accountExternalId: 'stripe:GBP', date: '2026-12-12', direction: 'out', amount: 492.55, internal: true, description: 'Stripe payout to bank' }),
        bankLine({ id: 'rev-in', accountExternalId: 'rev-gbp', date: '2026-12-12', direction: 'in', amount: 492.55, reviewStatus: 'explained', ledgerCode: '1290', description: 'STRIPE PAYMENTS UK' }),
      ],
      journals: [],
      vatRegistered: false,
      booksStart: null,
      yearEnd: { month: 12, day: 31 },
    } as unknown as LedgerInput
    const ledger = buildLedger(input)
    const balance = (code: string) => Math.round(ledger.postings.filter((p) => p.code === code).reduce((s, p) => s + p.amount, 0) * 100) / 100
    expect(balance('1202')).toBe(0)
    expect(balance('1200')).toBe(492.55)
    expect(balance('1290')).toBe(0)
    expect(balance('6800')).toBe(7.45)
    expect(balance('1100')).toBe(0)
    expect(balance('4000')).toBe(-500)
    expect(balance('9999')).toBe(0)
  })
})
