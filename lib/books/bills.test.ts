import { describe, expect, it } from 'vitest'
import {
  ageBucket,
  agedReport,
  averageWeeklySpend,
  billPostings,
  billState,
  cashForecast,
  parseBillInput,
  weekStart,
  type Bill,
} from '@/lib/books/bills'
import { buildLedger, ledgerImbalance, trialBalance, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'

const bill = (o: Partial<Bill> = {}): Bill => ({
  id: 'b1',
  supplier: 'Acme Print',
  reference: 'INV-9',
  description: null,
  issueDate: '2026-10-01',
  dueDate: '2026-10-31',
  currency: 'GBP',
  fxRateToGbp: 1,
  net: 100,
  vat: 20,
  ledgerCode: '6900',
  paidPersonallyOn: null,
  paidPersonallyCode: null,
  void: false,
  ...o,
})

const acc = (code: string, type: LedgerAccount['type'], subtype: string, bankAccountId: string | null = null): LedgerAccount => ({
  code,
  name: code,
  type,
  subtype,
  bankAccountId,
  system: true,
  archived: false,
})

const ACCOUNTS = [
  acc('1200', 'asset', 'bank', 'b-gbp'),
  acc('1201', 'asset', 'bank', 'b-eur'),
  acc('2100', 'liability', 'current_liability'),
  acc('2200', 'liability', 'current_liability'),
  acc('2500', 'liability', 'director'),
  acc('2501', 'liability', 'director'),
  acc('6900', 'expense', 'overhead'),
  acc('6950', 'expense', 'overhead'),
  acc('9999', 'asset', 'suspense'),
]

const input = (o: Partial<LedgerInput>): LedgerInput => ({
  accounts: ACCOUNTS,
  bankAccounts: [
    { id: 'b-gbp', externalId: 'ext-gbp', currency: 'GBP', balance: 0, name: 'GBP' },
    { id: 'b-eur', externalId: 'ext-eur', currency: 'EUR', balance: 0, name: 'EUR' },
  ],
  invoices: [],
  payments: [],
  expenses: [],
  bankLines: [],
  journals: [],
  vatRegistered: false,
  ...o,
})

const tb = (i: LedgerInput, code: string) =>
  trialBalance(buildLedger(i), i.accounts, '2026-12-31', { month: 12, day: 31 }).find((b) => b.account.code === code)?.balance ?? 0

const bankLine = (o: Record<string, unknown>) => ({
  id: 'l1',
  accountExternalId: 'ext-gbp',
  date: '2026-10-20',
  direction: 'out' as const,
  amount: 120,
  fee: 0,
  currency: 'GBP',
  billAmount: null,
  billCurrency: null,
  internal: false,
  state: 'completed',
  reviewStatus: 'explained',
  ledgerCode: '2100',
  amountGbp: null,
  description: 'Acme',
  billId: 'b1',
  ...o,
})

describe('bill postings', () => {
  it('posts the gross cost to creditors when not VAT registered', () => {
    const p = billPostings(bill(), [], false)
    expect(p.map((x) => [x.code, x.amount])).toEqual([
      ['6900', 120],
      ['2100', -120],
    ])
  })

  it('splits out VAT when registered', () => {
    const p = billPostings(bill(), [], true)
    expect(p.map((x) => [x.code, x.amount])).toEqual([
      ['6900', 100],
      ['2200', 20],
      ['2100', -120],
    ])
  })

  it('clears creditors to the loan account when paid personally', () => {
    const i = input({ bills: [bill({ paidPersonallyOn: '2026-10-05', paidPersonallyCode: '2501' })] })
    expect(ledgerImbalance(buildLedger(i))).toBe(0)
    expect(tb(i, '2100')).toBe(0)
    expect(tb(i, '2501')).toBe(-120)
    expect(tb(i, '6900')).toBe(120)
  })

  it('skips a void bill', () => {
    expect(billPostings(bill({ void: true }), [], false)).toEqual([])
  })

  it('clears creditors when paid from the bank', () => {
    const i = input({ bills: [bill()], bankLines: [bankLine({})] })
    expect(ledgerImbalance(buildLedger(i))).toBe(0)
    expect(tb(i, '2100')).toBe(0)
    expect(tb(i, '1200')).toBe(-120)
    expect(tb(i, '9999')).toBe(0)
  })

  it('books the exchange difference on a foreign bill paid in full', () => {
    const i = input({
      bills: [bill({ currency: 'EUR', fxRateToGbp: 0.85, net: 1000, vat: 0 })],
      bankLines: [bankLine({ accountExternalId: 'ext-eur', currency: 'EUR', amount: 1000, amountGbp: 870 })],
    })
    expect(ledgerImbalance(buildLedger(i))).toBe(0)
    expect(tb(i, '2100')).toBe(0)
    expect(tb(i, '6900')).toBe(850)
    expect(tb(i, '6950')).toBe(20)
  })
})

describe('bill state', () => {
  it('works out due, overdue, part paid and paid', () => {
    expect(billState(bill(), [], '2026-10-15').status).toBe('due')
    const late = billState(bill(), [], '2026-11-10')
    expect(late.status).toBe('overdue')
    expect(late.daysOverdue).toBe(10)
    const part = billState(bill(), [{ billId: 'b1', lineId: 'l', date: '2026-10-10', amount: 50, currency: 'GBP', amountGbp: 50 }], '2026-11-10')
    expect(part.status).toBe('part_paid')
    expect(part.outstanding).toBe(70)
    const paid = billState(bill(), [{ billId: 'b1', lineId: 'l', date: '2026-10-10', amount: 120, currency: 'GBP', amountGbp: 120 }], '2026-11-10')
    expect(paid.status).toBe('paid')
    expect(paid.daysOverdue).toBe(0)
    expect(billState(bill({ paidPersonallyOn: '2026-10-02' }), [], '2026-12-01').status).toBe('paid')
    expect(billState(bill({ void: true }), [], '2026-12-01').outstanding).toBe(0)
  })
})

describe('ageing', () => {
  it('buckets by days past due', () => {
    expect(ageBucket(0)).toBe('current')
    expect(ageBucket(1)).toBe('d30')
    expect(ageBucket(30)).toBe('d30')
    expect(ageBucket(31)).toBe('d60')
    expect(ageBucket(61)).toBe('d90')
    expect(ageBucket(91)).toBe('older')
  })

  it('groups by party and totals', () => {
    const item = (id: string, party: string, dueDate: string, amount: number) => ({
      id,
      party,
      reference: id,
      dueDate,
      currency: 'GBP',
      outstanding: amount,
      outstandingGbp: amount,
      href: '#',
    })
    const r = agedReport([item('a', 'Acme', '2026-12-10', 100), item('b', 'Acme', '2026-10-01', 50), item('c', 'Beta', '2026-11-20', 30)], '2026-12-04')
    expect(r.total).toBe(180)
    expect(r.parties[0].party).toBe('Acme')
    expect(r.parties[0].buckets.current).toBe(100)
    expect(r.parties[0].buckets.d90).toBe(50)
    expect(r.totals.d30).toBe(30)
  })
})

describe('cash forecast', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart('2026-12-04')).toBe('2026-11-30')
    expect(weekStart('2026-11-30')).toBe('2026-11-30')
  })

  it('averages spend over 12 weeks', () => {
    expect(averageWeeklySpend([{ date: '2026-12-01', amountGbp: 1200 }, { date: '2025-01-01', amountGbp: 999 }], '2026-12-04')).toBe(100)
  })

  it('rolls cash forward, with overdue items in week one', () => {
    const f = cashForecast({
      asAt: '2026-12-04',
      openingCash: 1000,
      receipts: [
        { date: '2026-11-01', label: 'late invoice', amountGbp: 500 },
        { date: '2026-12-15', label: 'invoice', amountGbp: 300 },
      ],
      bills: [{ date: '2026-12-08', label: 'bill', amountGbp: 2000 }],
      weeklyRegular: 70,
    })
    expect(f.weeks).toHaveLength(13)
    // Week one is Fri to Sun: 3 of 7 days of running costs.
    expect(f.weeks[0].receipts).toBe(500)
    expect(f.weeks[0].regular).toBe(30)
    expect(f.weeks[0].closing).toBe(1470)
    expect(f.weeks[1].billsDue).toBe(2000)
    expect(f.weeks[1].closing).toBe(-600)
    expect(f.weeks[2].receipts).toBe(300)
    expect(f.lowest.balance).toBeLessThan(0)
  })
})

describe('parseBillInput', () => {
  it('defaults the due date to 30 days', () => {
    const r = parseBillInput({ supplier: 'X', issue_date: '2026-10-01', net: 10, ledger_account_code: '6900' })
    expect(r.ok && r.bill.due_date).toBe('2026-10-31')
  })
  it('rejects bad input', () => {
    expect(parseBillInput({ issue_date: '2026-10-01', net: 10, ledger_account_code: '6900' }).ok).toBe(false)
    expect(parseBillInput({ supplier: 'X', issue_date: '2026-10-01', due_date: '2026-09-01', net: 10, ledger_account_code: '6900' }).ok).toBe(false)
    expect(parseBillInput({ supplier: 'X', issue_date: '2026-10-01', net: 0, vat: 0, ledger_account_code: '6900' }).ok).toBe(false)
    expect(parseBillInput({ supplier: 'X', issue_date: '2026-10-01', net: 10, currency: 'EUR', ledger_account_code: '6900' }).ok).toBe(false)
  })
})
