import { describe, expect, it } from 'vitest'
import {
  allocateDividend,
  corporationTax,
  distributableReserves,
  dividendJournalLines,
  loanSummary,
  s455Rate,
  salaryJournalLines,
  type Holder,
} from '@/lib/books/directors'
import { buildLedger, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'

const holders: Holder[] = [
  { id: 'rob', name: 'Rob', shares: 60, shareClass: 'Ordinary', dlaCode: '2501', isDirector: true, archived: false },
  { id: 'fran', name: 'Francesca', shares: 30, shareClass: 'Ordinary', dlaCode: '2502', isDirector: false, archived: false },
  { id: 'fred', name: 'Freddie', shares: 10, shareClass: 'Ordinary', dlaCode: null, isDirector: false, archived: false },
]

const acc = (code: string, type: LedgerAccount['type'], subtype: string): LedgerAccount => ({ code, name: code, type, subtype, bankAccountId: null, system: true, archived: false })
const ACCOUNTS = [
  acc('1200', 'asset', 'bank'),
  acc('2400', 'liability', 'current_liability'),
  acc('2501', 'liability', 'director'),
  acc('3000', 'equity', 'share_capital'),
  acc('3100', 'equity', 'retained_earnings'),
  acc('3200', 'equity', 'dividends'),
  acc('4000', 'income', 'sales'),
  acc('8000', 'expense', 'tax'),
]

const journal = (id: string, date: string, lines: Array<[string, number, number]>) => ({
  id,
  date,
  kind: 'manual' as const,
  reference: null,
  description: id,
  lines: lines.map(([accountCode, debit, credit]) => ({ accountCode, debit, credit, description: null })),
})

const input = (journals: LedgerInput['journals']): LedgerInput => ({
  accounts: ACCOUNTS,
  bankAccounts: [],
  invoices: [],
  payments: [],
  expenses: [],
  bankLines: [],
  journals,
  vatRegistered: false,
})

describe('dividends', () => {
  it('splits by shares from a total and posts to loan accounts', () => {
    const r = allocateDividend(holders, 'Ordinary', { total: 1000 })
    if ('error' in r) throw new Error(r.error)
    expect(r.perShare).toBe(10)
    expect(r.allocations.map((a) => a.amount)).toEqual([600, 300, 100])
    const lines = dividendJournalLines(r.allocations, holders)
    expect(lines[0]).toMatchObject({ accountCode: '3200', debit: 1000 })
    expect(lines.slice(1).map((l) => l.accountCode)).toEqual(['2501', '2502', '2400'])
  })

  it('refuses a class nobody holds', () => {
    expect(allocateDividend(holders, 'A', { total: 100 })).toEqual({ error: 'No one holds A shares. Add shareholders first.' })
  })
})

describe('salary', () => {
  it('owes net pay to the director and tax to HMRC', () => {
    const lines = salaryJournalLines({ gross: 1047.5, deductions: 0, employerNi: 0 }, holders[0])
    expect(lines).toEqual([
      { accountCode: '7000', debit: 1047.5, credit: 0, description: 'Salary, Rob' },
      { accountCode: '2501', debit: 0, credit: 1047.5, description: 'Net pay, Rob' },
    ])
    const taxed = salaryJournalLines({ gross: 2000, deductions: 300, employerNi: 150 }, holders[0])
    if ('error' in taxed) throw new Error(taxed.error)
    const debits = taxed.reduce((s, l) => s + l.debit, 0)
    const credits = taxed.reduce((s, l) => s + l.credit, 0)
    expect(debits).toBe(credits)
    expect(salaryJournalLines({ gross: 100, deductions: 0, employerNi: 0 }, holders[2])).toEqual({ error: 'Freddie has no loan account. Give them one first.' })
  })
})

describe('director loan', () => {
  it('works out the s455 risk on what was overdrawn at the year end', () => {
    const ledger = buildLedger(
      input([
        journal('draw', '2026-06-01', [['2501', 15000, 0], ['1200', 0, 15000]]),
        journal('repay', '2027-02-01', [['1200', 5000, 0], ['2501', 0, 5000]]),
      ])
    )
    const s = loanSummary(ledger, '2501', '2027-03-01', { month: 12, day: 31 })
    expect(s.balance).toBe(10000)
    expect(s.overdrawnAtYearEnd).toBe(15000)
    expect(s.s455Due).toBe('2027-10-01')
    expect(s.s455AtRisk).toBe(3575)
    expect(s.benefitInKind).toBe(true)
    expect(s455Rate('2026-03-31')).toBe(0.3375)
  })
})

describe('corporation tax and reserves', () => {
  it('applies the small profits rate and marginal relief', () => {
    expect(corporationTax(40000)).toBe(7600)
    expect(corporationTax(100000)).toBe(22750)
    expect(corporationTax(300000)).toBe(75000)
    expect(corporationTax(-5)).toBe(0)
  })

  it('leaves share capital and tax out of what can be paid', () => {
    const ledger = buildLedger(
      input([
        journal('capital', '2026-01-10', [['1200', 100, 0], ['3000', 0, 100]]),
        journal('sales', '2026-05-01', [['1200', 40000, 0], ['4000', 0, 40000]]),
        journal('div', '2026-06-01', [['3200', 10000, 0], ['2501', 0, 10000]]),
      ])
    )
    const r = distributableReserves(ledger, ACCOUNTS, '2026-12-31', { month: 12, day: 31 })
    expect(r.profitForYear).toBe(40000)
    expect(r.taxEstimate).toBe(7600)
    expect(r.broughtForward).toBe(-10000)
    expect(r.available).toBe(22400)
  })
})
