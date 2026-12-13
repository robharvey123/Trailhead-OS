import { describe, expect, it } from 'vitest'
import { buildLedger, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'
import { resolvePayPalOffer } from './offer'
import type { PayPalTransactionDetail } from './client'
import { paypalAmount } from './client'
import { classifyEvent, findTransferPair, mapStatus, normalisePayPalTransaction, paypalAccountId } from './normalise'

function tx(info: Partial<PayPalTransactionDetail['transaction_info']>, extra: Partial<PayPalTransactionDetail> = {}): PayPalTransactionDetail {
  return {
    transaction_info: {
      transaction_id: '8AB12345CD678901E',
      transaction_event_code: 'T0006',
      transaction_initiation_date: '2026-12-10T10:00:00+0000',
      transaction_updated_date: '2026-12-10T10:00:05+0000',
      transaction_status: 'S',
      ...info,
    },
    ...extra,
  }
}

describe('normalisePayPalTransaction', () => {
  it('maps a checkout payment received with its fee', () => {
    const row = normalisePayPalTransaction(
      tx(
        {
          transaction_amount: { currency_code: 'GBP', value: '500.00' },
          fee_amount: { currency_code: 'GBP', value: '-15.20' },
          invoice_id: 'TH-0027-1',
          transaction_subject: 'Invoice TH-0027',
        },
        { payer_info: { email_address: 'a@b.com', payer_name: { alternate_full_name: 'Acme Ltd' } } }
      )
    )
    expect(row).toMatchObject({
      provider: 'paypal',
      external_id: '8AB12345CD678901E',
      account_external_id: 'paypal:GBP',
      direction: 'in',
      amount: 500,
      fee: 15.2,
      currency: 'GBP',
      state: 'completed',
      internal: false,
      reference: 'TH-0027-1',
      description: 'Invoice TH-0027',
      merchant_name: 'Acme Ltd',
      suggested_account_code: null,
    })
    expect(row?.occurred_at).toBe('2026-12-10T10:00:00.000Z')
  })

  it('treats a withdrawal to the bank as internal money out', () => {
    const row = normalisePayPalTransaction(tx({ transaction_event_code: 'T0400', transaction_amount: { currency_code: 'GBP', value: '-484.80' } }))
    expect(row).toMatchObject({ type: 'withdrawal', internal: true, direction: 'out', amount: 484.8, description: 'Withdrawal from PayPal to bank', suggested_account_code: null })
  })

  it('treats currency conversion and bank deposits as internal', () => {
    expect(classifyEvent('T0200').internal).toBe(true)
    expect(classifyEvent('T0300').internal).toBe(true)
    expect(classifyEvent('T0006').internal).toBe(false)
  })

  it('codes a standalone fee to bank charges and keeps its amount as the line', () => {
    const row = normalisePayPalTransaction(
      tx({ transaction_event_code: 'T0106', transaction_amount: { currency_code: 'GBP', value: '-14.00' }, fee_amount: { currency_code: 'GBP', value: '-14.00' } })
    )
    expect(row).toMatchObject({ type: 'fee', amount: 14, fee: 0, direction: 'out', suggested_account_code: '6800' })
  })

  it('suggests an expense account for money paid out', () => {
    const row = normalisePayPalTransaction(
      tx({ transaction_event_code: 'T0001', transaction_amount: { currency_code: 'GBP', value: '-20.00' } }, { payer_info: { payer_name: { alternate_full_name: 'Canva Pty' } } })
    )
    expect(row?.suggested_account_code).toBe('6100')
  })

  it('skips rows with no money', () => {
    expect(normalisePayPalTransaction(tx({ transaction_amount: { currency_code: 'GBP', value: '0.00' } }))).toBeNull()
    expect(normalisePayPalTransaction(tx({}))).toBeNull()
  })

  it('maps statuses', () => {
    expect(mapStatus('S')).toBe('completed')
    expect(mapStatus('P')).toBe('pending')
    expect(mapStatus('V')).toBe('reverted')
    expect(mapStatus('D')).toBe('declined')
  })
})

describe('findTransferPair', () => {
  const withdrawal = { direction: 'out' as const, amount: 484.8, currency: 'GBP', occurred_at: '2026-12-10T10:00:00Z' }
  const line = (id: string, over: Partial<{ direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string; text: string }> = {}) => ({
    id,
    direction: 'in' as const,
    amount: 484.8,
    currency: 'GBP',
    occurred_at: '2026-12-11T09:00:00Z',
    text: 'PAYPAL EUROPE S.A.R.L.',
    ...over,
  })

  it('finds the bank side of a withdrawal', () => {
    expect(findTransferPair(withdrawal, [line('a')])).toBe('a')
  })

  it('needs the amount, direction, currency, a PayPal mention and the window', () => {
    expect(findTransferPair(withdrawal, [line('a', { amount: 484.81 })])).toBeNull()
    expect(findTransferPair(withdrawal, [line('a', { direction: 'out' })])).toBeNull()
    expect(findTransferPair(withdrawal, [line('a', { currency: 'EUR' })])).toBeNull()
    expect(findTransferPair(withdrawal, [line('a', { text: 'ACME LTD' })])).toBeNull()
    expect(findTransferPair(withdrawal, [line('a', { occurred_at: '2026-12-25T09:00:00Z' })])).toBeNull()
  })

  it('takes the earliest and never one already paired', () => {
    const lines = [line('late', { occurred_at: '2026-12-13T09:00:00Z' }), line('early')]
    expect(findTransferPair(withdrawal, lines)).toBe('early')
    expect(findTransferPair(withdrawal, lines, new Set(['early']))).toBe('late')
  })
})

describe('resolvePayPalOffer', () => {
  const base = { configured: true, enabled: true, sandbox: false, currency: 'GBP', viewerSignedIn: false }
  it('offers PayPal to clients in live mode with the switch on', () => {
    expect(resolvePayPalOffer(base)).toBe(true)
  })
  it('needs keys, the switch and a supported currency', () => {
    expect(resolvePayPalOffer({ ...base, configured: false })).toBe(false)
    expect(resolvePayPalOffer({ ...base, enabled: false })).toBe(false)
    expect(resolvePayPalOffer({ ...base, currency: 'AED' })).toBe(false)
  })
  it('hides sandbox checkout from clients', () => {
    expect(resolvePayPalOffer({ ...base, sandbox: true })).toBe(false)
    expect(resolvePayPalOffer({ ...base, sandbox: true, viewerSignedIn: true })).toBe(true)
  })
})

describe('paypalAmount', () => {
  it('formats with the currency decimals', () => {
    expect(paypalAmount(1234.5, 'GBP')).toBe('1234.50')
    expect(paypalAmount(1234.5, 'JPY')).toBe('1235')
  })
})

describe('PayPal in the ledger', () => {
  it('books a PayPal receipt gross, the fee to bank charges and the withdrawal through transfers', () => {
    const accounts: LedgerAccount[] = [
      ['1100', 'Trade debtors', 'asset', 'debtors', null],
      ['1200', 'Revolut GBP', 'asset', 'bank', 'b-rev'],
      ['1201', 'PayPal GBP', 'asset', 'bank', 'b-pp'],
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
        { id: 'b-pp', externalId: paypalAccountId('GBP'), currency: 'GBP', balance: 0, name: 'PayPal GBP' },
      ],
      invoices: [{ id: 'inv1', number: 'TH-0027', date: '2026-12-01', customer: 'Acme', currency: 'GBP', fxRateToGbp: 1, netGbp: 500, vatGbp: 0 }],
      payments: [{ id: 'p1', invoiceId: 'inv1', date: '2026-12-10', amount: 500, currency: 'GBP', bankTransactionId: 'pp-in', method: 'paypal' }],
      expenses: [],
      bankLines: [
        bankLine({ id: 'pp-in', accountExternalId: 'paypal:GBP', date: '2026-12-10', direction: 'in', amount: 500, fee: 15.2, reviewStatus: 'matched', description: 'Invoice TH-0027' }),
        bankLine({ id: 'pp-out', accountExternalId: 'paypal:GBP', date: '2026-12-10', direction: 'out', amount: 484.8, internal: true, description: 'Withdrawal' }),
        bankLine({ id: 'rev-in', accountExternalId: 'rev-gbp', date: '2026-12-11', direction: 'in', amount: 484.8, reviewStatus: 'explained', ledgerCode: '1290', description: 'PayPal' }),
      ],
      journals: [],
      vatRegistered: false,
      booksStart: null,
      yearEnd: { month: 12, day: 31 },
    } as unknown as LedgerInput
    const ledger = buildLedger(input)
    const balance = (code: string) => Math.round(ledger.postings.filter((p) => p.code === code).reduce((s, p) => s + p.amount, 0) * 100) / 100
    expect(balance('1201')).toBe(0)
    expect(balance('1200')).toBe(484.8)
    expect(balance('1290')).toBe(0)
    expect(balance('6800')).toBe(15.2)
    expect(balance('1100')).toBe(0)
    expect(balance('4000')).toBe(-500)
    expect(balance('9999')).toBe(0)
  })
})

describe('isReportingNotEnabled', () => {
  it('only matches the Transaction search refusal', async () => {
    const { PayPalError, REPORTING_NOT_ENABLED, isReportingNotEnabled } = await import('./client')
    expect(isReportingNotEnabled(new PayPalError('x', 403, REPORTING_NOT_ENABLED))).toBe(true)
    expect(isReportingNotEnabled(new PayPalError('x', 403, 'NOT_AUTHORIZED'))).toBe(false)
    expect(isReportingNotEnabled(new Error('x'))).toBe(false)
  })
})
