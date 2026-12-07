import { createHmac, generateKeyPairSync, verify } from 'crypto'
import { describe, expect, it } from 'vitest'
import { signRequest, signingMessage } from '@/lib/revolut/client'
import { matchIncomingPayment, referenceNamesInvoice, type OpenInvoice } from '@/lib/revolut/match'
import { normaliseTransaction, suggestAccount } from '@/lib/revolut/normalise'
import { buildCounterparty, draftStatus, toPayees, validatePayment } from '@/lib/revolut/payments'
import { expenseDetails, mapRevolutCategory, receiptExtension } from '@/lib/revolut/receipts'
import { resolveCardOffer } from '@/lib/revolut/card-links'
import { monthRange, reconcile, type ReconcileRow } from '@/lib/revolut/reconcile'
import { verifyRevolutSignature } from '@/lib/revolut/webhook'

const invoices: OpenInvoice[] = [
  { id: 'a', invoice_number: 'TH-0027', currency: 'GBP', balance: 1200 },
  { id: 'b', invoice_number: 'TH-0028', currency: 'USD', balance: 1200 },
  { id: 'c', invoice_number: 'TH-0030', currency: 'GBP', balance: 450.5 },
]

describe('referenceNamesInvoice', () => {
  it('tolerates spacing, case and dropped zeros', () => {
    for (const text of ['TH-0027', 'th0027', 'Invoice TH 27 thanks', 'PAYMENT TH-027/ACME']) {
      expect(referenceNamesInvoice(text, 'TH-0027')).toBe(true)
    }
  })
  it('does not match longer numbers or other prefixes', () => {
    expect(referenceNamesInvoice('TH-00271', 'TH-0027')).toBe(false)
    expect(referenceNamesInvoice('MONTH 27', 'TH-0027')).toBe(false)
    expect(referenceNamesInvoice('0027', 'TH-0027')).toBe(false)
  })
})

describe('matchIncomingPayment', () => {
  it('auto matches on reference and amount', () => {
    const r = matchIncomingPayment({ amount: 1200, currency: 'GBP', text: 'TH-0027' }, invoices)
    expect(r.kind).toBe('auto')
    expect(r.kind !== 'none' && r.invoice.id).toBe('a')
  })
  it('auto matches a part payment by reference', () => {
    const r = matchIncomingPayment({ amount: 600, currency: 'GBP', text: 'th0027 first half' }, invoices)
    expect(r.kind).toBe('auto')
  })
  it('only suggests an overpayment', () => {
    expect(matchIncomingPayment({ amount: 1300, currency: 'GBP', text: 'TH-0027' }, invoices).kind).toBe('suggest')
  })
  it('never matches across currencies', () => {
    expect(matchIncomingPayment({ amount: 1200, currency: 'EUR', text: 'TH-0027' }, invoices).kind).toBe('none')
  })
  it('suggests, never auto matches, on amount alone', () => {
    const r = matchIncomingPayment({ amount: 450.5, currency: 'GBP', text: 'From Acme Ltd' }, invoices)
    expect(r.kind).toBe('suggest')
  })
  it('leaves ambiguous amounts alone', () => {
    const two = [...invoices, { id: 'd', invoice_number: 'TH-0031', currency: 'GBP', balance: 450.5 }]
    expect(matchIncomingPayment({ amount: 450.5, currency: 'GBP', text: '' }, two).kind).toBe('none')
  })
})

describe('normaliseTransaction', () => {
  it('maps a card payment to an outgoing row with a category', () => {
    const [row] = normaliseTransaction({
      id: 't1', type: 'card_payment', state: 'completed', created_at: '2026-12-01T10:00:00Z',
      merchant: { name: 'Trainline', category_code: '4112' },
      legs: [{ leg_id: 'l1', account_id: 'acc', amount: -42.1, currency: 'GBP', description: 'Trainline' }],
    })
    expect(row).toMatchObject({ direction: 'out', amount: 42.1, internal: false, suggested_account_code: '6000' })
  })
  it('flags exchanges and own-account transfers as internal', () => {
    const rows = normaliseTransaction({
      id: 't2', type: 'exchange', state: 'completed', created_at: '2026-12-01T10:00:00Z',
      legs: [
        { leg_id: 'l1', account_id: 'gbp', amount: -100, currency: 'GBP' },
        { leg_id: 'l2', account_id: 'eur', amount: 115, currency: 'EUR' },
      ],
    })
    expect(rows.every((r) => r.internal && r.suggested_account_code === null)).toBe(true)
  })
})

describe('suggestAccount', () => {
  it('uses the merchant code, then the name', () => {
    expect(suggestAccount('5812', 'Somewhere')).toBe('6010')
    expect(suggestAccount(null, 'VERCEL INC')).toBe('6100')
    expect(suggestAccount(null, 'Uber Eats')).toBe('6010')
    expect(suggestAccount('4814', 'Vodafone')).toBe('6500')
    expect(suggestAccount(null, 'Company Pro plan fee')).toBe('6800')
    expect(suggestAccount(null, 'Anything', 'fee')).toBe('6800')
    expect(suggestAccount(null, 'Unknown Ltd')).toBe('6900')
  })
})

describe('verifyRevolutSignature', () => {
  const secret = 'wsk_test'
  const rawBody = '{"event":"TransactionCreated"}'
  const timestamp = '1783616701644'
  const good = `v1=${createHmac('sha256', secret).update(`v1.${timestamp}.${rawBody}`).digest('hex')}`
  const now = Number(timestamp) + 1000

  it('accepts a valid signature, including during rotation', () => {
    expect(verifyRevolutSignature({ rawBody, timestamp, signature: good, secret, now })).toBe(true)
    expect(verifyRevolutSignature({ rawBody, timestamp, signature: `v1=deadbeef, ${good}`, secret, now })).toBe(true)
  })
  it('rejects a tampered body, a wrong secret and a stale timestamp', () => {
    expect(verifyRevolutSignature({ rawBody: rawBody + ' ', timestamp, signature: good, secret, now })).toBe(false)
    expect(verifyRevolutSignature({ rawBody, timestamp, signature: good, secret: 'other', now })).toBe(false)
    expect(verifyRevolutSignature({ rawBody, timestamp, signature: good, secret, now: now + 6 * 60 * 1000 })).toBe(false)
  })
})

describe('request signing', () => {
  it('signs timestamp + method + path + query + body with Ed25519', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const message = signingMessage('1783616701644', 'get', '/api/1.0/transactions', 'count=500', '')
    expect(message).toBe('1783616701644GET/api/1.0/transactionscount=500')
    const signature = signRequest(privateKey, message)
    expect(verify(null, Buffer.from(message), publicKey, Buffer.from(signature, 'base64'))).toBe(true)
  })
})

describe('toMinorUnits', () => {
  it('rounds to whole pence without float drift', async () => {
    const { toMinorUnits } = await import('@/lib/revolut/merchant')
    expect(toMinorUnits(1200)).toBe(120000)
    expect(toMinorUnits(19.99)).toBe(1999)
    expect(toMinorUnits(0.29)).toBe(29)
  })
})

describe('supplier payments', () => {
  it('flattens counterparties and masks account numbers', () => {
    const payees = toPayees([
      { id: 'c2', name: 'Zed Ltd', created_at: '2026-01-01', accounts: [{ id: 'a1', currency: 'gbp', type: 'external', account_no: '12345678', sort_code: '040004' }] },
      { id: 'c1', name: 'Acme', created_at: '2026-01-02', accounts: [{ id: 'a2', currency: 'EUR', type: 'external', iban: 'DE89 3704 0044 0532 0130 00' }] },
      { id: 'c3', name: 'Revolut Pal', created_at: '2026-01-03' },
    ])
    expect(payees.map((p) => p.name)).toEqual(['Acme', 'Revolut Pal', 'Zed Ltd'])
    expect(payees[0]).toMatchObject({ counterparty_id: 'c1', account_id: 'a2', currency: 'EUR', hint: 'ending 3000' })
    expect(payees[1]).toMatchObject({ account_id: null, hint: 'Revolut account' })
    expect(payees[2].hint).toBe('ending 5678')
    expect(JSON.stringify(payees)).not.toContain('12345678')
  })

  it('maps draft states', () => {
    expect(draftStatus('CREATED')).toBe('awaiting_approval')
    expect(draftStatus(undefined)).toBe('awaiting_approval')
    expect(draftStatus('pending')).toBe('processing')
    expect(draftStatus('COMPLETED')).toBe('paid')
    expect(draftStatus('DECLINED')).toBe('failed')
    expect(draftStatus('DELETED')).toBe('cancelled')
  })

  it('builds UK and IBAN counterparties', () => {
    expect(buildCounterparty({ kind: 'company', name: ' Acme  Ltd ', currency: 'gbp', sort_code: '04-00-04', account_no: '1234 5678' })).toEqual({
      company_name: 'Acme Ltd',
      bank_country: 'GB',
      currency: 'GBP',
      sort_code: '040004',
      account_no: '12345678',
    })
    expect(buildCounterparty({ kind: 'individual', name: 'Mary Jane Smith', currency: 'EUR', iban: 'de89 3704 0044 0532 0130 00', bic: 'COBADEFF' })).toEqual({
      individual_name: { first_name: 'Mary Jane', last_name: 'Smith' },
      bank_country: 'DE',
      currency: 'EUR',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFF',
    })
  })

  it('rejects bad payee details', () => {
    expect(() => buildCounterparty({ kind: 'company', name: 'Acme', currency: 'GBP', sort_code: '0400', account_no: '12345678' })).toThrow(/sort code/)
    expect(() => buildCounterparty({ kind: 'company', name: 'Acme', currency: 'GBP', sort_code: '040004', account_no: '123' })).toThrow(/account number/)
    expect(() => buildCounterparty({ kind: 'company', name: 'Acme', currency: 'EUR' })).toThrow(/IBAN/)
    expect(() => buildCounterparty({ kind: 'individual', name: 'Cher', currency: 'GBP', sort_code: '040004', account_no: '12345678' })).toThrow(/first and last/)
  })

  it('validates payments', () => {
    const base = { counterparty_id: 'c1', payee_name: 'Acme', amount: 120.456, currency: 'gbp', reference: ' INV 12 ' }
    expect(validatePayment(base, '2026-12-04')).toMatchObject({ amount: 120.46, currency: 'GBP', reference: 'INV 12', scheduled_for: null, counterparty_account_id: null })
    expect(() => validatePayment({ ...base, amount: 0 }, '2026-12-04')).toThrow(/amount/)
    expect(() => validatePayment({ ...base, reference: ' ' }, '2026-12-04')).toThrow(/reference/)
    expect(() => validatePayment({ ...base, counterparty_id: '' }, '2026-12-04')).toThrow(/who to pay/)
    expect(() => validatePayment({ ...base, scheduled_for: '2026-12-04' }, '2026-12-04')).toThrow(/future/)
    expect(validatePayment({ ...base, scheduled_for: '2026-12-10' }, '2026-12-04').scheduled_for).toBe('2026-12-10')
  })
})

describe('revolut receipts', () => {
  it('maps Revolut categories onto ours', () => {
    expect(mapRevolutCategory('Software & IT')).toBe('6100')
    expect(mapRevolutCategory('Travel and accommodation')).toBe('6000')
    expect(mapRevolutCategory('Meals')).toBe('6010')
    expect(mapRevolutCategory('Client entertainment')).toBe('6910')
    expect(mapRevolutCategory('Software subscriptions')).toBe('6110')
    expect(mapRevolutCategory('Office supplies')).toBe('6600')
    expect(mapRevolutCategory('Professional fees')).toBe('6310')
    expect(mapRevolutCategory('Sundries')).toBeNull()
    expect(mapRevolutCategory(undefined)).toBeNull()
  })

  it('picks a file extension from the type or the first bytes', () => {
    expect(receiptExtension('image/jpeg', new Uint8Array())).toBe('jpg')
    expect(receiptExtension('application/pdf', new Uint8Array())).toBe('pdf')
    expect(receiptExtension('application/octet-stream', new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe('pdf')
    expect(receiptExtension('', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg')
    expect(receiptExtension('', new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('png')
    expect(receiptExtension('application/json', new Uint8Array([0x7b, 0x7d]))).toBeNull()
  })

  it('takes category and tax rate from the largest split', () => {
    const details = expenseDetails({
      id: 'e1',
      state: 'approved',
      expense_date: '2026-12-01T10:00:00Z',
      transaction_id: 't1',
      receipt_ids: ['r1', ''],
      splits: [
        { amount: { amount: 5, currency: 'GBP' }, category: { name: 'Meals' }, tax_rate: { percentage: 0 } },
        { amount: { amount: 95, currency: 'GBP' }, category: { name: ' Software ' }, tax_rate: { percentage: 20 } },
      ],
    })
    expect(details).toEqual({
      revolut_expense_id: 'e1',
      revolut_expense_state: 'approved',
      revolut_category: 'Software',
      tax_rate_percent: 20,
      receipt_ids: ['r1'],
    })
    expect(expenseDetails({ id: 'e2', expense_date: '2026-12-01' })).toMatchObject({ revolut_category: null, tax_rate_percent: null, receipt_ids: [] })
  })
})

describe('resolveCardOffer', () => {
  it('needs the merchant key, then the invoice choice beats the default', () => {
    expect(resolveCardOffer({ configured: false, defaultOn: true, override: true })).toBe(false)
    expect(resolveCardOffer({ configured: true, defaultOn: true, override: null })).toBe(true)
    expect(resolveCardOffer({ configured: true, defaultOn: false, override: undefined })).toBe(false)
    expect(resolveCardOffer({ configured: true, defaultOn: false, override: true })).toBe(true)
    expect(resolveCardOffer({ configured: true, defaultOn: true, override: false })).toBe(false)
  })
})

describe('reconcile', () => {
  const row = (o: Partial<ReconcileRow>): ReconcileRow => ({
    direction: 'out',
    amount: 10,
    fee: 0,
    currency: 'GBP',
    state: 'completed',
    internal: false,
    review_status: 'new',
    ...o,
  })

  it('totals each currency and counts what is unexplained', () => {
    const [gbp, eur] = reconcile([
      row({ direction: 'in', amount: 1200, review_status: 'matched' }),
      row({ amount: 30.1, review_status: 'expensed', fee: 0.5 }),
      row({ amount: 12.2, review_status: 'ignored' }),
      row({ amount: 45, state: 'pending' }),
      row({ amount: 99, state: 'declined' }),
      row({ amount: 500, internal: true }),
      row({ currency: 'EUR', direction: 'in', amount: 800 }),
    ])
    expect(gbp).toMatchObject({
      currency: 'GBP',
      moneyIn: 1200,
      moneyOut: 87.3,
      fees: 0.5,
      matchedIn: 1200,
      expensedOut: 30.1,
      dismissed: 12.2,
      unexplained: 45,
      unexplainedCount: 1,
      pendingCount: 1,
      internalCount: 1,
      lines: 4,
      explainedPercent: 75,
    })
    expect(eur).toMatchObject({ currency: 'EUR', moneyIn: 800, unexplainedCount: 1, explainedPercent: 0 })
  })

  it('is fully explained when there is nothing to explain', () => {
    expect(reconcile([row({ internal: true })])[0].explainedPercent).toBe(100)
    expect(reconcile([])).toEqual([])
  })

  it('resolves month ranges', () => {
    const now = new Date('2026-12-04T12:00:00Z')
    const dec = monthRange(undefined, now)
    expect(dec).toMatchObject({ month: '2026-12', prev: '2026-11', next: null })
    expect(dec.start.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(monthRange('2026-01', now)).toMatchObject({ month: '2026-01', prev: '2025-12', next: '2026-02' })
    expect(monthRange('2026-13', now).month).toBe('2026-12')
  })
})
