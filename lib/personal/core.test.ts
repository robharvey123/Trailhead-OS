import { generateKeyPairSync, createPublicKey, verify } from 'crypto'
import { describe, expect, it } from 'vitest'
import {
  cashFlowByMonth,
  categorise,
  consentState,
  consentValidUntil,
  dlaFlag,
  ebStableId,
  findTransferPairs,
  gbpPrice,
  kindFromCashAccountType,
  mergeBalances,
  netWorth,
  normaliseKrakenAsset,
  parseEbTransaction,
  parseExchangeForm,
  parseManualForm,
  pickBalance,
  spendingByCategory,
  topPayees,
  validWalletAddress,
  type BusinessLine,
} from './core'
import { binanceSignature, coinbaseJwt, krakenSignature } from './crypto'
import { enableBankingJwt } from './enable-banking'

const now = new Date('2026-12-12T09:00:00Z')

describe('net worth', () => {
  it('adds assets, subtracts debts whatever sign the bank used, skips excluded and unpriced', () => {
    const nw = netWorth([
      { kind: 'current', value_gbp: 2500, is_liability: false, include_in_net_worth: true },
      { kind: 'savings', value_gbp: 10000, is_liability: false, include_in_net_worth: true },
      { kind: 'credit_card', value_gbp: -800, is_liability: true, include_in_net_worth: true },
      { kind: 'mortgage', value_gbp: 200000, is_liability: true, include_in_net_worth: true },
      { kind: 'property', value_gbp: 450000, is_liability: false, include_in_net_worth: true },
      { kind: 'crypto', value_gbp: 1234.56, is_liability: false, include_in_net_worth: true },
      { kind: 'crypto', value_gbp: null, is_liability: false, include_in_net_worth: true },
      { kind: 'pension', value_gbp: 99999, is_liability: false, include_in_net_worth: false },
    ])
    expect(nw.assets).toBe(463734.56)
    expect(nw.liabilities).toBe(200800)
    expect(nw.netWorth).toBe(262934.56)
    expect(nw.cash).toBe(12500)
    expect(nw.crypto).toBe(1234.56)
    expect(nw.other).toBe(450000)
    expect(nw.unpriced).toBe(1)
  })
})

describe('categorise', () => {
  it('matches common UK payees', () => {
    expect(categorise('CARD PAYMENT TO TESCO STORES 2345', null, -42.1)).toBe('Groceries')
    expect(categorise(null, 'Deliveroo', -23)).toBe('Eating out')
    expect(categorise('Octopus Energy DD', null, -120)).toBe('Bills')
    expect(categorise(null, 'Netflix.com', -10.99)).toBe('Subscriptions')
    expect(categorise(null, 'Coinbase UK', -500)).toBe('Investments')
    expect(categorise(null, 'Premier Inn', -89)).toBe('Travel')
    expect(categorise('random shop', null, -5)).toBe('Other')
  })
  it('treats money in as income unless it is an investment withdrawal', () => {
    expect(categorise('Refund Tesco', null, 10)).toBe('Income')
    expect(categorise(null, 'Kraken', 300)).toBe('Investments')
  })
  it("never guesses a director's loan", () => {
    expect(categorise(null, 'TRAILHEAD HOLDINGS LTD', 2000)).toBe('Income')
    expect(categorise(null, 'TRAILHEAD HOLDINGS LTD', -2000)).toBe('Other')
  })
})

describe('transfers between own accounts', () => {
  it('pairs equal and opposite moves on two accounts within three days, once each', () => {
    const ids = findTransferPairs([
      { id: 'a', account_id: 'rev', booked_on: '2026-12-01', amount: -500, currency: 'GBP' },
      { id: 'b', account_id: 'monzo', booked_on: '2026-12-02', amount: 500, currency: 'GBP' },
      { id: 'c', account_id: 'rev', booked_on: '2026-12-01', amount: -500, currency: 'GBP' },
      { id: 'd', account_id: 'rev', booked_on: '2026-12-01', amount: 500, currency: 'GBP' }, // same account: not a transfer
      { id: 'e', account_id: 'monzo', booked_on: '2026-12-20', amount: 500, currency: 'GBP' }, // too late
    ])
    expect([...ids].sort()).toEqual(['a', 'b'])
  })
})

describe('cash flow and spending', () => {
  const txs = [
    { booked_on: '2026-12-03', amount: 3000, is_transfer: false, category: 'Income', counterparty: 'Employer', description: null },
    { booked_on: '2026-12-04', amount: -100, is_transfer: false, category: 'Groceries', counterparty: 'Tesco', description: null },
    { booked_on: '2026-12-05', amount: -50, is_transfer: false, category: 'Groceries', counterparty: 'TESCO', description: null },
    { booked_on: '2026-12-06', amount: -500, is_transfer: true, category: 'Transfers', counterparty: 'Me', description: null },
    { booked_on: '2026-12-07', amount: -1000, is_transfer: false, category: 'Investments', counterparty: 'Coinbase', description: null },
    { booked_on: '2026-11-04', amount: -90, is_transfer: false, category: 'Groceries', counterparty: 'Aldi', description: null },
    { booked_on: '2026-10-04', amount: -60, is_transfer: false, category: 'Groceries', counterparty: 'Aldi', description: null },
  ]
  it('sums money in and out per month and leaves transfers out', () => {
    const flow = cashFlowByMonth(txs, 3, now)
    expect(flow.map((f) => f.month)).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(flow[2]).toEqual({ month: '2026-12', moneyIn: 3000, moneyOut: 1150, net: 1850 })
  })
  it('spending leaves out transfers and investments and averages the three months before', () => {
    const s = spendingByCategory(txs, now)
    expect(s).toEqual([{ category: 'Groceries', thisMonth: 150, lastMonth: 90, average: 50 }])
  })
  it('groups payees case-insensitively', () => {
    expect(topPayees(txs).find((p) => p.payee === 'Aldi')).toEqual({ payee: 'Aldi', total: 150, count: 2 })
    expect(topPayees(txs).find((p) => p.payee === 'Tesco')).toEqual({ payee: 'Tesco', total: 150, count: 2 })
  })
})

describe("director's loan flags", () => {
  const business: BusinessLine[] = [
    { id: 'biz-out', direction: 'out', amount: 1500, currency: 'GBP', occurred_at: '2026-12-02T10:00:00Z', description: 'To Rob Harvey' },
    { id: 'biz-in', direction: 'in', amount: 250, currency: 'GBP', occurred_at: '2026-12-09T10:00:00Z', description: 'From R Harvey' },
  ]
  it('matches money into Rob against money out of the company', () => {
    const f = dlaFlag({ booked_on: '2026-12-03', amount: 1500, currency: 'GBP', description: 'Faster payment', counterparty: 'R HARVEY' }, business)
    expect(f?.businessLineId).toBe('biz-out')
    expect(f?.reason).toMatch(/lent you/)
  })
  it('matches money from Rob against money into the company', () => {
    const f = dlaFlag({ booked_on: '2026-12-08', amount: -250, currency: 'GBP', description: null, counterparty: 'Someone' }, business)
    expect(f?.businessLineId).toBe('biz-in')
    expect(f?.reason).toMatch(/lent the company/)
  })
  it('flags a payment naming Trailhead even with no mirror', () => {
    const f = dlaFlag({ booked_on: '2026-06-01', amount: -40, currency: 'GBP', description: 'Trailhead Holdings', counterparty: null }, business)
    expect(f).toEqual({ reason: 'Paid to Trailhead. A loan to the company, or something else?', businessLineId: null })
  })
  it('ignores unrelated lines, wrong direction and far-off dates', () => {
    expect(dlaFlag({ booked_on: '2026-12-03', amount: -1500, currency: 'GBP', description: 'Tesco', counterparty: null }, business)).toBeNull()
    expect(dlaFlag({ booked_on: '2026-12-20', amount: 1500, currency: 'GBP', description: null, counterparty: null }, business)).toBeNull()
  })
})

describe('bank consent', () => {
  it('flags two weeks out and after expiry', () => {
    expect(consentState(null, now).state).toBe('none')
    expect(consentState('2027-02-01T00:00:00Z', now).state).toBe('ok')
    expect(consentState('2026-12-20T00:00:00Z', now)).toEqual({ state: 'renew_soon', daysLeft: 7 })
    expect(consentState('2026-12-01T00:00:00Z', now).state).toBe('expired')
  })
  it('asks for the bank maximum, capped at 180 days, 90 by default', () => {
    expect(consentValidUntil(null, now).slice(0, 10)).toBe('2027-03-12')
    expect(consentValidUntil(365 * 86400, now).slice(0, 10)).toBe('2027-06-10')
    expect(consentValidUntil(30 * 86400, now).slice(0, 10)).toBe('2027-01-11')
  })
})

describe('Enable Banking payloads', () => {
  it('signs money by the credit/debit indicator and picks a description', () => {
    expect(
      parseEbTransaction({
        entry_reference: 'r1',
        transaction_amount: { amount: '12.50', currency: 'GBP' },
        credit_debit_indicator: 'DBIT',
        status: 'BOOK',
        booking_date: '2026-12-10',
        remittance_information: ['CARD PAYMENT', 'TESCO'],
        creditor: { name: 'Tesco' },
      })
    ).toEqual({ external_id: 'r1', booked_on: '2026-12-10', amount: -12.5, currency: 'GBP', description: 'CARD PAYMENT TESCO', counterparty: 'Tesco', pending: false })
    const credit = parseEbTransaction({ transaction_amount: { amount: 100, currency: 'GBP' }, credit_debit_indicator: 'CRDT', status: 'PDNG', value_date: '2026-12-11', debtor: { name: 'Fran' } })
    expect(credit?.amount).toBe(100)
    expect(credit?.pending).toBe(true)
    expect(credit?.counterparty).toBe('Fran')
    expect(credit?.external_id).toContain('2026-12-11')
    expect(parseEbTransaction({ transaction_amount: null, booking_date: '2026-12-10' })).toBeNull()
  })
  it('prefers the booked closing balance', () => {
    expect(pickBalance([{ balance_type: 'ITAV', balance_amount: { amount: '90', currency: 'GBP' } }, { balance_type: 'CLBD', balance_amount: { amount: '100.10', currency: 'GBP' } }])).toEqual({ amount: 100.1, currency: 'GBP' })
    expect(pickBalance([])).toBeNull()
  })
  it('maps account types and keeps a stable id across renewals', () => {
    expect(kindFromCashAccountType('CARD')).toBe('credit_card')
    expect(kindFromCashAccountType('SVGS')).toBe('savings')
    expect(kindFromCashAccountType('CACC')).toBe('current')
    expect(ebStableId({ uid: 'u1', identification_hash: 'h1' })).toBe('h1')
    expect(ebStableId({ uid: 'u1' })).toBe('u1')
  })
})

describe('crypto', () => {
  it('normalises Kraken codes and merges balances', () => {
    expect(['XXBT', 'XETH', 'ZGBP', 'ETH.F', 'SOL.S', 'DOT'].map(normaliseKrakenAsset)).toEqual(['BTC', 'ETH', 'GBP', 'ETH', 'SOL', 'DOT'])
    expect(mergeBalances([{ asset: 'ETH', quantity: 1 }, { asset: 'ETH', quantity: 0.5 }, { asset: 'DOGE', quantity: 0 }])).toEqual([{ asset: 'ETH', quantity: 1.5 }])
  })
  it('prices from units-per-pound rates', () => {
    expect(gbpPrice('BTC', { BTC: '0.00002' })).toBeCloseTo(50000)
    expect(gbpPrice('GBP', {})).toBe(1)
    expect(gbpPrice('NOPE', {})).toBeNull()
  })
  it('checks wallet address shapes', () => {
    expect(validWalletAddress('BTC', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')).toBe(true)
    expect(validWalletAddress('BTC', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT')).toBe(true)
    expect(validWalletAddress('ETH', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe(true)
    expect(validWalletAddress('ETH', '0x123')).toBe(false)
    expect(validWalletAddress('SOL', 'So11111111111111111111111111111111111111112')).toBe(true)
  })
  it('signs Kraken requests per their documented example', () => {
    // Example from Kraken's REST authentication docs.
    const secret = 'kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg=='
    const body = 'nonce=1616492376594&ordertype=limit&pair=XBTUSD&price=37500&type=buy&volume=1.25'
    expect(krakenSignature('/0/private/AddOrder', '1616492376594', body, secret)).toBe('4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ==')
  })
  it('signs Binance queries with HMAC-SHA256 hex', () => {
    // Example from Binance's SIGNED endpoint docs.
    const q = 'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559'
    expect(binanceSignature(q, 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j')).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71')
  })
  it('builds a Coinbase ES256 JWT that verifies', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const pem = privateKey.export({ type: 'sec1', format: 'pem' }).toString()
    const jwt = coinbaseJwt('organizations/o/apiKeys/k', pem, 'GET', 'api.coinbase.com', '/api/v3/brokerage/accounts', 1000)
    const [h, b, s] = jwt.split('.')
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toMatchObject({ sub: 'organizations/o/apiKeys/k', iss: 'cdp', uri: 'GET api.coinbase.com/api/v3/brokerage/accounts', exp: 1120 })
    expect(verify('SHA256', Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true)
  })
  it('builds an Enable Banking RS256 JWT with the app id as kid', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const jwt = enableBankingJwt('app-123', pem.replace(/\n/g, '\\n'), 1000)
    const [h, b, s] = jwt.split('.')
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' })
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1000, exp: 4600 })
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${b}`), createPublicKey(privateKey), Buffer.from(s, 'base64url'))).toBe(true)
  })
})

describe('forms', () => {
  it('needs a PEM private key for Coinbase and accepts pasted \\n escapes', () => {
    expect(parseExchangeForm({ provider: 'coinbase', key: 'k', secret: 'abc' }).ok).toBe(false)
    const ok = parseExchangeForm({ provider: 'coinbase', key: 'k', secret: '-----BEGIN EC PRIVATE KEY-----\\nabc\\n-----END EC PRIVATE KEY-----' })
    expect(ok.ok && ok.secret.includes('\n')).toBe(true)
    expect(parseExchangeForm({ provider: 'ftx', key: 'k', secret: 's' }).ok).toBe(false)
  })
  it('parses a manual value in pounds', () => {
    expect(parseManualForm({ name: 'House', kind: 'property', value: '£450,000' })).toEqual({ ok: true, name: 'House', kind: 'property', value: 450000, notes: null })
    expect(parseManualForm({ name: 'X', kind: 'boat', value: '1' }).ok).toBe(false)
  })
})

describe('statement upload', () => {
  it('keys identical same-day lines by position so a re-upload adds nothing', async () => {
    const { statementTransactions } = await import('./core')
    const lines = [
      { date: '2026-12-02', details: 'Tesco | Card payment', direction: 'out' as const, amount: 5 },
      { date: '2026-12-01', details: 'Salary', direction: 'in' as const, amount: 2000 },
      { date: '2026-12-02', details: 'Tesco', direction: 'out' as const, amount: 5 },
    ]
    const a = statementTransactions(lines)
    expect(a.map((t) => t.external_id)).toEqual(['stmt:2026-12-01|2000.00|1', 'stmt:2026-12-02|-5.00|1', 'stmt:2026-12-02|-5.00|2'])
    expect(a[1]).toMatchObject({ counterparty: 'Tesco', description: 'Card payment', amount: -5 })
    expect(statementTransactions([...lines].reverse()).map((t) => t.external_id)).toEqual(a.map((t) => t.external_id))
  })
})
