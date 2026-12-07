import { describe, expect, it } from 'vitest'
import {
  STANDARD_EXPENSE_ACCOUNTS,
  expenseAccountLabel,
  expenseAccountOf,
  expenseAccountOptions,
  isExpenseAccount,
  resolveExpenseAccount,
} from './expense-accounts'

describe('resolveExpenseAccount', () => {
  it('takes a code as is and maps the old category names', () => {
    expect(resolveExpenseAccount('6300')).toBe('6300')
    expect(resolveExpenseAccount('travel')).toBe('6000')
    expect(resolveExpenseAccount('Software')).toBe('6100')
    expect(resolveExpenseAccount('other')).toBe('6900')
    expect(resolveExpenseAccount('stationery')).toBeNull()
    expect(resolveExpenseAccount(null)).toBeNull()
  })
})

describe('expenseAccountOf', () => {
  it('prefers the code, then the category, then Other expenses', () => {
    expect(expenseAccountOf({ ledger_account_code: '6500', category: 'travel' })).toBe('6500')
    expect(expenseAccountOf({ ledger_account_code: null, category: 'meals' })).toBe('6010')
    expect(expenseAccountOf({})).toBe('6900')
  })
})

describe('expenseAccountOptions', () => {
  const chart = [
    ...STANDARD_EXPENSE_ACCOUNTS,
    { code: '0031', name: 'Computer equipment depreciation', type: 'asset' as const, subtype: 'fixed_asset' },
    { code: '1100', name: 'Trade debtors', type: 'asset' as const, subtype: 'current_asset' },
    { code: '7100', name: 'Depreciation', type: 'expense' as const, subtype: 'overhead' },
    { code: '8000', name: 'Corporation tax', type: 'expense' as const, subtype: 'tax' },
    { code: '6920', name: 'Archived thing', type: 'expense' as const, subtype: 'overhead', archived: true },
  ]
  const options = expenseAccountOptions(chart)

  it('lists the most used accounts first', () => {
    expect(options[0]).toEqual({ code: '6000', name: 'Travel', group: 'Most used' })
    expect(options.filter((o) => o.group === 'Most used').map((o) => o.code)).toContain('6300')
  })

  it('leaves out balance sheet, tax, depreciation and archived accounts', () => {
    const codes = options.map((o) => o.code)
    for (const c of ['0031', '1100', '7100', '8000', '6920']) expect(codes).not.toContain(c)
    expect(codes).toContain('0030')
    expect(codes).toContain('6700')
  })

  it('falls back to the standard chart when none is loaded', () => {
    expect(expenseAccountOptions([]).length).toBeGreaterThan(10)
  })

  it('names a code', () => {
    expect(expenseAccountLabel('6800', options)).toBe('Bank charges')
    expect(isExpenseAccount({ code: '2500', name: 'DLA', type: 'liability', subtype: 'director' })).toBe(false)
  })
})
