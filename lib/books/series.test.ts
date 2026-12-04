import { describe, expect, it } from 'vitest'
import { buildLedger, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'
import { monthlyCash, monthlyLoans, monthlyProfit, monthsBetween, spendByAccount } from '@/lib/books/series'

const acc = (code: string, type: LedgerAccount['type'], subtype: string, bankAccountId: string | null = null): LedgerAccount => ({
  code,
  name: `Account ${code}`,
  type,
  subtype,
  bankAccountId,
  system: true,
  archived: false,
})

const ACCOUNTS = [
  acc('1100', 'asset', 'current_asset'),
  acc('1200', 'asset', 'bank', 'b1'),
  acc('2200', 'liability', 'current_liability'),
  acc('2501', 'liability', 'director'),
  acc('4000', 'income', 'sales'),
  acc('6100', 'expense', 'overhead'),
  acc('6300', 'expense', 'overhead'),
  acc('8000', 'expense', 'tax'),
  acc('9999', 'asset', 'suspense'),
]

const input: LedgerInput = {
  accounts: ACCOUNTS,
  bankAccounts: [{ id: 'b1', externalId: 'x', currency: 'GBP', balance: 0, name: 'Main' }],
  invoices: [{ id: 'i1', number: 'TH-1', date: '2026-01-10', customer: 'A', currency: 'GBP', fxRateToGbp: 1, netGbp: 1000, vatGbp: 0 }],
  payments: [{ id: 'p1', invoiceId: 'i1', date: '2026-02-05', amount: 1000, currency: 'GBP', bankTransactionId: 'l1' }],
  expenses: [],
  bankLines: [
    { id: 'l1', accountExternalId: 'x', date: '2026-02-05', direction: 'in', amount: 1000, fee: 0, currency: 'GBP', billAmount: null, billCurrency: null, internal: false, state: 'completed', reviewStatus: 'matched', ledgerCode: null, amountGbp: null, description: 'A' },
    { id: 'l2', accountExternalId: 'x', date: '2026-02-20', direction: 'out', amount: 200, fee: 0, currency: 'GBP', billAmount: null, billCurrency: null, internal: false, state: 'completed', reviewStatus: 'explained', ledgerCode: '6300', amountGbp: null, description: 'Acct' },
    { id: 'l3', accountExternalId: 'x', date: '2026-03-02', direction: 'out', amount: 300, fee: 0, currency: 'GBP', billAmount: null, billCurrency: null, internal: false, state: 'completed', reviewStatus: 'explained', ledgerCode: '2501', amountGbp: null, description: 'To Rob' },
    { id: 'l4', accountExternalId: 'x', date: '2026-03-03', direction: 'out', amount: 50, fee: 0, currency: 'GBP', billAmount: null, billCurrency: null, internal: false, state: 'completed', reviewStatus: 'explained', ledgerCode: '6100', amountGbp: null, description: 'SaaS' },
  ],
  journals: [],
  vatRegistered: false,
}

describe('series', () => {
  const ledger = buildLedger(input)

  it('lists months inclusive', () => {
    expect(monthsBetween('2025-11-15', '2026-02-01')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })

  it('works out profit by month', () => {
    expect(monthlyProfit(ledger, ACCOUNTS, '2026-01-01', '2026-03-31')).toEqual([
      { month: '2026-01', income: 1000, costs: 0, profit: 1000 },
      { month: '2026-02', income: 0, costs: 200, profit: -200 },
      { month: '2026-03', income: 0, costs: 50, profit: -50 },
    ])
  })

  it('runs cash to each month end', () => {
    expect(monthlyCash(ledger, ACCOUNTS, '2026-01-01', '2026-03-31').map((r) => r.cash)).toEqual([0, 800, 450])
  })

  it('shows a director overdrawn as negative', () => {
    const loans = monthlyLoans(ledger, ACCOUNTS, '2026-01-01', '2026-03-31')
    expect(loans).toHaveLength(1)
    expect(loans[0].points.map((p) => p.owedToDirector)).toEqual([0, 0, -300])
  })

  it('ranks spend by account', () => {
    expect(spendByAccount(ledger, ACCOUNTS, '2026-01-01', '2026-12-31').map((r) => [r.code, r.amount])).toEqual([
      ['6300', 200],
      ['6100', 50],
    ])
  })
})
