import { createHmac, generateKeyPairSync, verify } from 'crypto'
import { describe, expect, it } from 'vitest'
import { signRequest, signingMessage } from '@/lib/revolut/client'
import { matchIncomingPayment, referenceNamesInvoice, type OpenInvoice } from '@/lib/revolut/match'
import { normaliseTransaction, suggestCategory } from '@/lib/revolut/normalise'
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
    expect(row).toMatchObject({ direction: 'out', amount: 42.1, internal: false, suggested_category: 'travel' })
  })
  it('flags exchanges and own-account transfers as internal', () => {
    const rows = normaliseTransaction({
      id: 't2', type: 'exchange', state: 'completed', created_at: '2026-12-01T10:00:00Z',
      legs: [
        { leg_id: 'l1', account_id: 'gbp', amount: -100, currency: 'GBP' },
        { leg_id: 'l2', account_id: 'eur', amount: 115, currency: 'EUR' },
      ],
    })
    expect(rows.every((r) => r.internal && r.suggested_category === null)).toBe(true)
  })
})

describe('suggestCategory', () => {
  it('uses the merchant code, then the name', () => {
    expect(suggestCategory('5812', 'Somewhere')).toBe('meals')
    expect(suggestCategory(null, 'VERCEL INC')).toBe('software')
    expect(suggestCategory(null, 'Uber Eats')).toBe('meals')
    expect(suggestCategory(null, 'Unknown Ltd')).toBe('other')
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
