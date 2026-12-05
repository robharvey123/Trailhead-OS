import { describe, expect, it } from 'vitest'
import {
  accountStatement,
  balanceSheet,
  buildLedger,
  financialYear,
  ledgerImbalance,
  ledgerProfitAndLoss,
  trialBalance,
  type LedgerAccount,
  type LedgerBankLine,
  type LedgerInput,
} from '@/lib/books/ledger'

const acc = (code: string, name: string, type: LedgerAccount['type'], subtype: string, bankAccountId: string | null = null): LedgerAccount => ({
  code,
  name,
  type,
  subtype,
  bankAccountId,
  system: true,
  archived: false,
})

const ACCOUNTS: LedgerAccount[] = [
  acc('1100', 'Trade debtors', 'asset', 'current_asset'),
  acc('1200', 'Revolut GBP', 'asset', 'bank', 'b-gbp'),
  acc('1201', 'Revolut USD', 'asset', 'bank', 'b-usd'),
  acc('1250', 'Not in feed', 'asset', 'current_asset'),
  acc('1290', 'Transfers', 'asset', 'bank'),
  acc('1299', 'Unknown bank', 'asset', 'bank'),
  acc('2200', 'VAT', 'liability', 'current_liability'),
  acc('2500', 'DLA', 'liability', 'director'),
  acc('3000', 'Share capital', 'equity', 'share_capital'),
  acc('3100', 'Retained earnings', 'equity', 'retained_earnings'),
  acc('4000', 'Sales', 'income', 'sales'),
  acc('6000', 'Travel', 'expense', 'overhead'),
  acc('6100', 'Software', 'expense', 'overhead'),
  acc('6800', 'Bank charges', 'expense', 'overhead'),
  acc('6900', 'Other', 'expense', 'overhead'),
  acc('6950', 'Currency', 'expense', 'overhead'),
  acc('9999', 'Suspense', 'asset', 'suspense'),
]

const line = (o: Partial<LedgerBankLine>): LedgerBankLine => ({
  id: 'l1',
  accountExternalId: 'ext-gbp',
  date: '2026-10-10',
  direction: 'out',
  amount: 10,
  fee: 0,
  currency: 'GBP',
  billAmount: null,
  billCurrency: null,
  internal: false,
  state: 'completed',
  reviewStatus: 'new',
  ledgerCode: null,
  amountGbp: null,
  description: 'Line',
  ...o,
})

const base = (o: Partial<LedgerInput> = {}): LedgerInput => ({
  accounts: ACCOUNTS,
  bankAccounts: [
    { id: 'b-gbp', externalId: 'ext-gbp', currency: 'GBP', balance: 0, name: 'Main' },
    { id: 'b-usd', externalId: 'ext-usd', currency: 'USD', balance: 0, name: 'Main' },
  ],
  invoices: [],
  payments: [],
  expenses: [],
  bankLines: [],
  journals: [],
  vatRegistered: false,
  ...o,
})

const balanceOf = (input: LedgerInput, code: string, asAt = '2026-12-31') => {
  const ledger = buildLedger(input)
  return trialBalance(ledger, input.accounts, asAt, { month: 12, day: 31 }).find((b) => b.account.code === code)?.balance ?? 0
}

describe('financial year', () => {
  it('finds the year around a date', () => {
    expect(financialYear('2026-06-01', { month: 12, day: 31 })).toEqual({ start: '2026-01-01', end: '2026-12-31' })
    expect(financialYear('2026-12-31', { month: 12, day: 31 })).toEqual({ start: '2026-01-01', end: '2026-12-31' })
    expect(financialYear('2026-06-01', { month: 3, day: 31 })).toEqual({ start: '2026-04-01', end: '2027-03-31' })
    expect(financialYear('2026-02-10', { month: 3, day: 31 })).toEqual({ start: '2025-04-01', end: '2026-03-31' })
    expect(financialYear('2028-02-29', { month: 2, day: 29 })).toEqual({ start: '2027-03-01', end: '2028-02-29' })
  })
})

describe('buildLedger', () => {
  it('posts an invoice and its bank payment, and balances', () => {
    const input = base({
      invoices: [{ id: 'i1', number: 'TH-1', date: '2026-10-01', customer: 'Acme', currency: 'GBP', fxRateToGbp: 1, netGbp: 1000, vatGbp: 200 }],
      payments: [{ id: 'p1', invoiceId: 'i1', date: '2026-10-05', amount: 1200, currency: 'GBP', bankTransactionId: 'l1' }],
      bankLines: [line({ id: 'l1', direction: 'in', amount: 1200, reviewStatus: 'matched', date: '2026-10-05' })],
    })
    const ledger = buildLedger(input)
    expect(ledgerImbalance(ledger)).toBe(0)
    expect(balanceOf(input, '1100')).toBe(0)
    expect(balanceOf(input, '1200')).toBe(1200)
    expect(balanceOf(input, '4000')).toBe(-1000)
    expect(balanceOf(input, '2200')).toBe(-200)
    expect(balanceOf(input, '9999')).toBe(0)
  })

  it('puts a payment with no bank line in payments not in the feed', () => {
    const input = base({
      invoices: [{ id: 'i1', number: 'TH-1', date: '2026-10-01', customer: '', currency: 'GBP', fxRateToGbp: 1, netGbp: 500, vatGbp: 0 }],
      payments: [{ id: 'p1', invoiceId: 'i1', date: '2026-10-05', amount: 500, currency: 'GBP', bankTransactionId: null }],
    })
    expect(balanceOf(input, '1250')).toBe(500)
    expect(balanceOf(input, '1100')).toBe(0)
  })

  it('runs a Direct Debit through GoCardless clearing to nil', () => {
    const input = base({
      accounts: [...ACCOUNTS, acc('1260', 'GoCardless clearing', 'asset', 'current_asset')],
      invoices: [{ id: 'i1', number: 'TH-1', date: '2026-10-01', customer: 'Acme', currency: 'GBP', fxRateToGbp: 1, netGbp: 300, vatGbp: 0 }],
      payments: [{ id: 'p1', invoiceId: 'i1', date: '2026-10-05', amount: 300, currency: 'GBP', bankTransactionId: null, method: 'direct_debit' }],
      gocardlessFees: [{ id: 'po1', date: '2026-10-07', amount: 3.84, reference: 'GC-1' }],
      bankLines: [line({ id: 'l9', direction: 'in', amount: 296.16, reviewStatus: 'explained', ledgerCode: '1260', date: '2026-10-07' })],
    })
    expect(ledgerImbalance(buildLedger(input))).toBe(0)
    expect(balanceOf(input, '1260')).toBe(0)
    expect(balanceOf(input, '1100')).toBe(0)
    expect(balanceOf(input, '1200')).toBe(296.16)
    expect(balanceOf(input, '6800')).toBe(3.84)
    expect(balanceOf(input, '1250')).toBe(0)
  })

  it('credits the bank for a bank expense and the director for a personal one', () => {
    const input = base({
      expenses: [
        { id: 'e1', date: '2026-10-10', description: 'GitHub', amount: 10, currency: 'GBP', category: 'software', vatGbp: 0, ledgerCode: null, bankTransactionId: 'l1' },
        { id: 'e2', date: '2026-10-11', description: 'Train', amount: 40, currency: 'GBP', category: 'travel', vatGbp: 0, ledgerCode: null, bankTransactionId: null },
      ],
      bankLines: [line({ id: 'l1', reviewStatus: 'expensed' })],
    })
    expect(ledgerImbalance(buildLedger(input))).toBe(0)
    expect(balanceOf(input, '6100')).toBe(10)
    expect(balanceOf(input, '1200')).toBe(-10)
    expect(balanceOf(input, '6000')).toBe(40)
    expect(balanceOf(input, '2500')).toBe(-40)
  })

  it('reclaims VAT on expenses only when registered', () => {
    const expense = { id: 'e1', date: '2026-10-10', description: 'Laptop bag', amount: 120, currency: 'GBP', category: 'equipment', vatGbp: 20, ledgerCode: '6900', bankTransactionId: null }
    expect(balanceOf(base({ expenses: [expense] }), '6900')).toBe(120)
    const registered = base({ expenses: [expense], vatRegistered: true })
    expect(balanceOf(registered, '6900')).toBe(100)
    expect(balanceOf(registered, '2200')).toBe(20)
  })

  it('sends unexplained lines to suspense and explained lines to their account', () => {
    const input = base({
      bankLines: [
        line({ id: 'l1', amount: 7000, description: 'To ROBERT HARVEY' }),
        line({ id: 'l2', amount: 50, ledgerCode: '2500', reviewStatus: 'explained' }),
        line({ id: 'l3', direction: 'in', amount: 100, ledgerCode: '3000', reviewStatus: 'explained' }),
      ],
    })
    expect(balanceOf(input, '9999')).toBe(7000)
    expect(balanceOf(input, '2500')).toBe(50)
    expect(balanceOf(input, '3000')).toBe(-100)
    expect(balanceOf(input, '1200')).toBe(-6950)
  })

  it('skips failed lines and posts fees to bank charges', () => {
    const input = base({
      bankLines: [
        line({ id: 'l1', state: 'declined', amount: 99 }),
        line({ id: 'l2', direction: 'in', amount: 1, fee: 0.21, ledgerCode: '4000', reviewStatus: 'explained' }),
      ],
    })
    expect(balanceOf(input, '1200')).toBe(0.79)
    expect(balanceOf(input, '6800')).toBe(0.21)
  })

  it('values USD lines from the exchange, and books what is left as a currency difference', () => {
    const input = base({
      invoices: [{ id: 'i1', number: 'TH-25', date: '2026-09-01', customer: 'WA', currency: 'USD', fxRateToGbp: 0.75, netGbp: 7500, vatGbp: 0 }],
      payments: [{ id: 'p1', invoiceId: 'i1', date: '2026-10-06', amount: 10000, currency: 'USD', bankTransactionId: 'u-in' }],
      bankLines: [
        line({ id: 'u-in', accountExternalId: 'ext-usd', currency: 'USD', direction: 'in', amount: 10000, reviewStatus: 'matched', date: '2026-10-06' }),
        line({ id: 'u-out', accountExternalId: 'ext-usd', currency: 'USD', direction: 'out', amount: 10000, billAmount: 7600, billCurrency: 'GBP', internal: true, date: '2026-10-07' }),
        line({ id: 'g-in', accountExternalId: 'ext-gbp', direction: 'in', amount: 7600, internal: true, date: '2026-10-07' }),
      ],
    })
    const ledger = buildLedger(input)
    expect(ledgerImbalance(ledger)).toBe(0)
    expect(balanceOf(input, '1201')).toBe(0)
    expect(balanceOf(input, '1200')).toBe(7600)
    expect(balanceOf(input, '1290')).toBe(0)
    expect(balanceOf(input, '1100')).toBe(0)
    // A gain of 100: a credit on the currency account.
    expect(balanceOf(input, '6950')).toBe(-100)
  })

  it('estimates an unmatched foreign line from the nearest exchange and flags it', () => {
    const input = base({
      bankLines: [
        line({ id: 'u-in', accountExternalId: 'ext-usd', currency: 'USD', direction: 'in', amount: 1000, date: '2026-10-06' }),
        line({ id: 'u-out', accountExternalId: 'ext-usd', currency: 'USD', direction: 'out', amount: 1000, billAmount: 750, billCurrency: 'GBP', internal: true, date: '2026-10-06' }),
        line({ id: 'g-in', direction: 'in', amount: 750, internal: true, date: '2026-10-06' }),
      ],
    })
    const ledger = buildLedger(input)
    expect(ledger.issues.map((i) => i.kind)).toEqual(['estimated_rate'])
    expect(balanceOf(input, '9999')).toBe(-750)
    expect(ledgerImbalance(ledger)).toBe(0)
  })

  it('flags a foreign line it cannot value and leaves it out', () => {
    const ledger = buildLedger(base({ bankLines: [line({ id: 'e1', currency: 'EUR', accountExternalId: 'ext-eur', amount: 50 })] }))
    expect(ledger.issues[0].kind).toBe('unconverted')
    expect(ledger.postings).toHaveLength(0)
  })

  it('adds manual journals', () => {
    const input = base({
      journals: [
        {
          id: 'j1',
          date: '2026-01-01',
          kind: 'opening',
          reference: null,
          description: 'Opening balances',
          lines: [
            { accountCode: '1200', debit: 500, credit: 0, description: null },
            { accountCode: '3000', debit: 0, credit: 100, description: null },
            { accountCode: '3100', debit: 0, credit: 400, description: null },
          ],
        },
      ],
    })
    expect(ledgerImbalance(buildLedger(input))).toBe(0)
    expect(balanceOf(input, '1200')).toBe(500)
  })
})

describe('reports', () => {
  const input = base({
    invoices: [
      { id: 'i0', number: 'TH-0', date: '2025-11-01', customer: '', currency: 'GBP', fxRateToGbp: 1, netGbp: 300, vatGbp: 0 },
      { id: 'i1', number: 'TH-1', date: '2026-03-01', customer: '', currency: 'GBP', fxRateToGbp: 1, netGbp: 1000, vatGbp: 0 },
    ],
    payments: [
      { id: 'p0', invoiceId: 'i0', date: '2025-11-10', amount: 300, currency: 'GBP', bankTransactionId: 'l0' },
      { id: 'p1', invoiceId: 'i1', date: '2026-03-10', amount: 1000, currency: 'GBP', bankTransactionId: 'l1' },
    ],
    expenses: [{ id: 'e1', date: '2026-04-01', description: 'Train', amount: 100, currency: 'GBP', category: 'travel', vatGbp: 0, ledgerCode: null, bankTransactionId: null }],
    bankLines: [
      line({ id: 'l0', direction: 'in', amount: 300, date: '2025-11-10', reviewStatus: 'matched' }),
      line({ id: 'l1', direction: 'in', amount: 1000, date: '2026-03-10', reviewStatus: 'matched' }),
      line({ id: 'l2', amount: 250, date: '2026-05-01', ledgerCode: '2500', reviewStatus: 'explained' }),
    ],
  })
  const ye = { month: 12, day: 31 }

  it('rolls earlier years into retained earnings', () => {
    const ledger = buildLedger(input)
    const tb = trialBalance(ledger, ACCOUNTS, '2026-12-31', ye)
    const get = (code: string) => tb.find((b) => b.account.code === code)?.balance ?? 0
    expect(get('3100')).toBe(-300)
    expect(get('4000')).toBe(-1000)
    expect(tb.reduce((s, b) => s + b.balance, 0)).toBeCloseTo(0, 6)
  })

  it('builds a balance sheet that balances', () => {
    const bs = balanceSheet(buildLedger(input), ACCOUNTS, '2026-12-31', ye)
    expect(bs.currentAssets.total).toBe(1050)
    // The director paid 100 personally, the company paid 250 to the director.
    expect(bs.currentLiabilities.lines.find((l) => l.code === '2500')?.amount).toBe(-150)
    expect(bs.profitForYear).toBe(900)
    expect(bs.equity.total).toBe(300)
    expect(bs.difference).toBe(0)
  })

  it('reports profit and loss by account for a period', () => {
    const pnl = ledgerProfitAndLoss(buildLedger(input), ACCOUNTS, '2026-01-01', '2026-12-31')
    expect(pnl.income).toBe(1000)
    expect(pnl.costs).toBe(100)
    expect(pnl.profit).toBe(900)
  })

  it('gives an account statement with opening and running balance', () => {
    const bank = ACCOUNTS.find((a) => a.code === '1200') as LedgerAccount
    const st = accountStatement(buildLedger(input), bank, '2026-01-01', '2026-12-31', ye)
    expect(st.opening).toBe(300)
    expect(st.lines.map((l) => l.balance)).toEqual([1300, 1050])
    expect(st.closing).toBe(1050)
    const sales = ACCOUNTS.find((a) => a.code === '4000') as LedgerAccount
    expect(accountStatement(buildLedger(input), sales, '2026-01-01', '2026-12-31', ye).opening).toBe(0)
  })
})

import { parseAmount, parseJournal, parseTrialBalance, splitCsvLine, suggestAccount } from '@/lib/books/journals'

describe('journals', () => {
  const accounts: LedgerAccount[] = [
    ...ACCOUNTS,
    { code: '1202', name: 'Tide account GBP', type: 'asset', subtype: 'bank', bankAccountId: 'b-tide', system: true, archived: false },
    { code: '2100', name: 'Trade creditors', type: 'liability', subtype: 'current_liability', bankAccountId: null, system: false, archived: false },
  ]

  it('rejects an unbalanced journal and accepts a balanced one', () => {
    const lines = [
      { accountCode: '1200', debit: 100, credit: 0 },
      { accountCode: '3000', debit: 0, credit: 90 },
    ]
    expect(parseJournal({ date: '2026-01-01', description: 'Opening', lines }, accounts)).toEqual({ ok: false, error: 'Debits and credits differ by 10.00' })
    lines[1].credit = 100
    const ok = parseJournal({ date: '2026-01-01', description: 'Opening', kind: 'opening', lines }, accounts)
    expect(ok.ok).toBe(true)
  })

  it('reads amounts in common formats', () => {
    expect(parseAmount('£1,234.56')).toBe(1234.56)
    expect(parseAmount('(12.00)')).toBe(-12)
    expect(parseAmount('')).toBe(0)
    expect(splitCsvLine('"Director\'s Loan Account","1,000.00",')).toEqual(["Director's Loan Account", '1,000.00', ''])
  })

  it('suggests accounts for FreeAgent names', () => {
    expect(suggestAccount("907 Director's Loan Account", accounts)).toBe('2500')
    expect(suggestAccount('Tide Business Account', accounts)).toBe('1202')
    expect(suggestAccount('Share Capital', accounts)).toBe('3000')
    expect(suggestAccount('VAT', accounts)).toBe('2200')
    expect(suggestAccount('Something odd', accounts)).toBe(null)
  })

  it('reads a debit and credit trial balance', () => {
    const csv = [
      'Trial Balance as at 31 Dec 2026',
      'Code,Account,Debit,Credit',
      '750,Tide Business Account,"1,500.00",',
      "907,Director's Loan Account,,400.00",
      '900,Share Capital,,100.00',
      '001,Sales,,"5,000.00"',
      'Total,,"1,500.00","5,500.00"',
    ].join('\n')
    const { rows } = parseTrialBalance(csv, accounts)
    expect(rows).toEqual([
      { label: '750 Tide Business Account', balance: 1500, accountCode: '1202' },
      { label: "907 Director's Loan Account", balance: -400, accountCode: '2500' },
      { label: '900 Share Capital', balance: -100, accountCode: '3000' },
      { label: '001 Sales', balance: -5000, accountCode: '4000' },
    ])
  })
})

describe('books start', () => {
  it('leaves out records before the start date but keeps journals', () => {
    const input = base({
      booksStart: '2027-01-01',
      bankLines: [line({ id: 'old', amount: 50, date: '2026-12-20' }), line({ id: 'new', amount: 20, date: '2027-01-05' })],
      journals: [
        {
          id: 'j',
          date: '2027-01-01',
          kind: 'opening',
          reference: null,
          description: 'Opening',
          lines: [
            { accountCode: '1200', debit: 100, credit: 0, description: null },
            { accountCode: '3100', debit: 0, credit: 100, description: null },
          ],
        },
      ],
    })
    expect(balanceOf(input, '1200', '2027-02-01')).toBe(80)
    expect(balanceOf(input, '9999', '2027-02-01')).toBe(20)
  })
})

describe('expense rounding', () => {
  it('takes the bank figure when an expense is pennies out', () => {
    const input = base({
      expenses: [{ id: 'e1', date: '2026-09-15', description: 'Dinner', amount: 40.03, currency: 'GBP', category: 'meals', vatGbp: 0, ledgerCode: '6900', bankTransactionId: 'l1' }],
      bankLines: [line({ id: 'l1', amount: 40, reviewStatus: 'expensed' })],
    })
    const ledger = buildLedger(input)
    expect(ledger.issues).toHaveLength(0)
    expect(balanceOf(input, '6900')).toBe(40)
    expect(balanceOf(input, '9999')).toBe(0)
  })
})
