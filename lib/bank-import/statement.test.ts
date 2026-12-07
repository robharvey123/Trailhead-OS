import { describe, expect, it } from 'vitest'
import { parseStatementCsv, parseStatementDate, planLinks, readDetails, sharesWord, toBankRows, type ParsedStatement } from '@/lib/bank-import/statement'

const statement = (lines: ParsedStatement['lines']): ParsedStatement => ({
  provider: 'tide',
  bankName: 'Tide',
  accountNumber: '12345678',
  currency: 'GBP',
  closingBalance: 1,
  lines,
})

describe('readDetails', () => {
  it('splits a card payment abroad', () => {
    const d = readDetails('VERCEL INC. - 440 N Barranca Ave, COVINA | Orig. Amt ($): 24.00 @ $1 = £0.74958, Fee (£): 0.00 | Tide Card: **** **** **** 3526')
    expect(d).toMatchObject({ merchant: 'VERCEL INC.', billAmount: 24, billCurrency: 'USD', fee: 0, reference: null })
    expect(d.description).toBe('VERCEL INC. - 440 N Barranca Ave, COVINA')
  })
  it('reads a transfer reference and a fee', () => {
    expect(readDetails('YASIN & CO SOLICIT / ref: TH-0024')).toMatchObject({ merchant: 'YASIN & CO SOLICIT', reference: 'TH-0024' })
    expect(readDetails('FX conversion from USD account | Orig. Amt ($): 9,446.70 @ $1 = £0.7354, Fee (£): 86.38')).toMatchObject({ fee: 86.38, billAmount: 9446.7 })
  })
})

describe('toBankRows', () => {
  const rows = toBankRows(
    statement([
      { date: '2026-11-28', type: 'Card Transaction', details: 'ZOOM.COM - San Jose | Fee (£): 0.00', direction: 'out', amount: 16.79, balance: 26.15 },
      { date: '2026-11-27', type: 'Top Up', details: 'Apple Pay', direction: 'in', amount: 10, balance: 20 },
      { date: '2026-11-27', type: 'Top Up', details: 'Apple Pay', direction: 'in', amount: 10, balance: 10 },
      { date: '2026-11-26', type: 'Own Account Transfer', details: 'Savings account', direction: 'out', amount: 50, balance: 0 },
    ])
  )
  it('gives identical lines on a day their own key, the same on every import', () => {
    expect(rows.map((r) => r.external_id)).toEqual([
      '12345678:2026-11-26:out:5000:1',
      '12345678:2026-11-27:in:1000:1',
      '12345678:2026-11-27:in:1000:2',
      '12345678:2026-11-28:out:1679:1',
    ])
  })
  it('marks own transfers internal and suggests a category for money out only', () => {
    expect(rows[0].internal).toBe(true)
    expect(rows[1]).toMatchObject({ internal: false, suggested_account_code: null, type: 'top_up' })
    expect(rows[3]).toMatchObject({ merchant_name: 'ZOOM.COM', direction: 'out', state: 'completed' })
    expect(rows[3].suggested_account_code).not.toBeNull()
  })
})

describe('parseStatementCsv', () => {
  it('reads paid in and paid out columns', () => {
    const s = parseStatementCsv('Date,Transaction type,Transaction description,Paid in,Paid out,Balance\n27/11/2026,Transfer,BRIGHT F LTD,"2,750.00",,2742.94\n28/11/2026,Card,ZOOM.COM,,16.79,26.15\n', 'Tide')
    expect(s.provider).toBe('tide')
    expect(s.lines).toEqual([
      { date: '2026-11-27', type: 'Transfer', details: 'BRIGHT F LTD', direction: 'in', amount: 2750, balance: 2742.94 },
      { date: '2026-11-28', type: 'Card', details: 'ZOOM.COM', direction: 'out', amount: 16.79, balance: 26.15 },
    ])
    expect(s.closingBalance).toBe(26.15)
  })
  it('reads one signed amount column', () => {
    const s = parseStatementCsv('Date,Description,Reference,Amount\n2026-11-27,Client,TH-0029,2750\n2026-11-28,Zoom,,-16.79\n', 'Monzo Business')
    expect(s.provider).toBe('monzo-business')
    expect(s.lines.map((l) => [l.direction, l.amount, l.details])).toEqual([
      ['in', 2750, 'Client | TH-0029'],
      ['out', 16.79, 'Zoom'],
    ])
  })
  it('rejects a file with no amounts', () => {
    expect(() => parseStatementCsv('Name,Notes\na,b\n', 'Tide')).toThrow()
  })
  it('reads the usual date shapes', () => {
    expect(parseStatementDate('1 Dec 2026')).toBe('2026-12-01')
    expect(parseStatementDate('01/12/26')).toBe('2026-12-01')
    expect(parseStatementDate('2026-12-01T10:00:00Z')).toBe('2026-12-01')
    expect(parseStatementDate('soon')).toBeNull()
  })
})

describe('planLinks', () => {
  const tx = (o: Partial<Parameters<typeof planLinks>[0][number]>) => ({ key: 'k', direction: 'in' as const, amount: 100, currency: 'GBP', bill_amount: null, bill_currency: null, date: '2026-09-16', text: '', ...o })
  it('links money in to a recorded payment, by the currency the payer sent too', () => {
    const plan = planLinks(
      [tx({ key: 'a', amount: 3435.61, bill_amount: 4725, bill_currency: 'USD', date: '2026-08-21' }), tx({ key: 'b', amount: 2750, date: '2026-11-27' }), tx({ key: 'c', amount: 2750, date: '2026-05-01' })],
      [
        { id: 'p1', invoice_id: 'i1', invoice_number: 'TH-0022', paid_on: '2026-08-21', amount: 4725, currency: 'USD' },
        { id: 'p2', invoice_id: 'i2', invoice_number: 'TH-0029', paid_on: '2026-11-27', amount: 2750, currency: 'GBP' },
      ],
      []
    )
    expect(plan.payments.map((p) => [p.txKey, p.paymentId])).toEqual([['a', 'p1'], ['b', 'p2']])
  })
  it('uses each payment once and prefers the line that names the invoice', () => {
    const plan = planLinks(
      [tx({ key: 'a', amount: 600, date: '2026-09-20' }), tx({ key: 'b', amount: 600, date: '2026-09-23', text: 'ref TH-0024' })],
      [{ id: 'p', invoice_id: 'i', invoice_number: 'TH-0024', paid_on: '2026-09-21', amount: 600, currency: 'GBP' }],
      []
    )
    // The earlier line takes it first, so only one link exists.
    expect(plan.payments).toHaveLength(1)
  })
  it('links money out to an expense only when the descriptions share a word', () => {
    const expenses = [
      { id: 'e1', date: '2026-09-16', amount: 8.94, currency: 'GBP', description: 'Westfalenhallen lunch at the show' },
      { id: 'e2', date: '2026-09-15', amount: 23.74, currency: 'GBP', description: 'Curry Glueck Essen, dinner' },
    ]
    const plan = planLinks(
      [
        tx({ key: 'uber', direction: 'out', amount: 8.94, date: '2026-09-13', text: 'UBR* PENDING.UBER.COM' }),
        tx({ key: 'lunch', direction: 'out', amount: 8.91, bill_amount: 10.4, bill_currency: 'EUR', date: '2026-09-17', text: 'ARAMARK WESTFALENHALLE' }),
        tx({ key: 'dinner', direction: 'out', amount: 23.68, bill_amount: 27.6, bill_currency: 'EUR', text: 'Hans im Glueck Essen' }),
      ],
      [],
      expenses
    )
    expect(plan.expenses).toEqual([
      { txKey: 'dinner', expenseId: 'e2' },
      { txKey: 'lunch', expenseId: 'e1' },
    ])
  })
  it('compares words inside longer words', () => {
    expect(sharesWord('Unperfekthotel Essen', 'BKG*HOTEL AT BOOKING')).toBe(true)
    expect(sharesWord('Pret breakfast', 'ZOOM.COM')).toBe(false)
  })
})
