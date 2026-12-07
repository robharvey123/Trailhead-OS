// Costs are coded to the Books chart of accounts. This is the one list: the
// expense form, the bank feed, bank rules, suggestions and the MCP tools all
// pick a nominal account. Old category names (travel, software...) are still
// accepted as shortcuts and turned into their account. Pure, no IO.

import type { LedgerAccount } from './ledger'

/** Fallback when nothing better is known. */
export const DEFAULT_EXPENSE_ACCOUNT = '6900'

/** The six old category names, as the account each one posts to. */
export const LEGACY_CATEGORY_ACCOUNTS: Record<string, string> = {
  travel: '6000',
  meals: '6010',
  software: '6100',
  subscriptions: '6110',
  equipment: '6200',
  other: '6900',
}

/** The accounts most costs go to, shown first in every picker. */
export const COMMON_EXPENSE_CODES = ['6000', '6010', '6100', '6110', '6200', '6300', '6400', '6500', '6600', '6800', '6900'] as const

/**
 * Names for the standard expense accounts, used when the chart has not been
 * loaded (and in tests). The chart in the database wins when it is there.
 */
export const STANDARD_EXPENSE_ACCOUNTS: Array<Pick<LedgerAccount, 'code' | 'name' | 'type' | 'subtype'>> = [
  { code: '0030', name: 'Computer equipment', type: 'asset', subtype: 'fixed_asset' },
  { code: '0040', name: 'Office equipment', type: 'asset', subtype: 'fixed_asset' },
  { code: '5000', name: 'Cost of sales', type: 'expense', subtype: 'cost_of_sales' },
  { code: '5100', name: 'Subcontractors', type: 'expense', subtype: 'cost_of_sales' },
  { code: '6000', name: 'Travel', type: 'expense', subtype: 'overhead' },
  { code: '6010', name: 'Subsistence and meals', type: 'expense', subtype: 'overhead' },
  { code: '6020', name: 'Mileage', type: 'expense', subtype: 'overhead' },
  { code: '6100', name: 'Software', type: 'expense', subtype: 'overhead' },
  { code: '6110', name: 'Subscriptions', type: 'expense', subtype: 'overhead' },
  { code: '6200', name: 'Equipment under £1,000', type: 'expense', subtype: 'overhead' },
  { code: '6300', name: 'Accountancy fees', type: 'expense', subtype: 'overhead' },
  { code: '6310', name: 'Legal and professional fees', type: 'expense', subtype: 'overhead' },
  { code: '6400', name: 'Advertising and marketing', type: 'expense', subtype: 'overhead' },
  { code: '6500', name: 'Telephone and internet', type: 'expense', subtype: 'overhead' },
  { code: '6600', name: 'Office costs and stationery', type: 'expense', subtype: 'overhead' },
  { code: '6610', name: 'Use of home as office', type: 'expense', subtype: 'overhead' },
  { code: '6700', name: 'Insurance', type: 'expense', subtype: 'overhead' },
  { code: '6800', name: 'Bank charges', type: 'expense', subtype: 'overhead' },
  { code: '6810', name: 'Card and payment processing fees', type: 'expense', subtype: 'overhead' },
  { code: '6900', name: 'Other expenses', type: 'expense', subtype: 'overhead' },
  { code: '6910', name: 'Entertaining (not allowable)', type: 'expense', subtype: 'overhead' },
  { code: '7030', name: 'Pension contributions', type: 'expense', subtype: 'staff' },
]

export interface ExpenseAccountOption {
  code: string
  name: string
  /** Picker group label. */
  group: string
}

/** Accounts a cost can be coded to: expense accounts and fixed assets (not their depreciation). */
export function isExpenseAccount(a: Pick<LedgerAccount, 'code' | 'name' | 'type' | 'subtype'> & { archived?: boolean }): boolean {
  if (a.archived) return false
  if (a.type === 'expense') return a.subtype !== 'tax' && a.code !== '7100' && a.code !== '6950'
  return a.type === 'asset' && a.subtype === 'fixed_asset' && !/depreciation/i.test(a.name)
}

const GROUPS: Record<string, string> = {
  cost_of_sales: 'Cost of sales',
  overhead: 'Overheads',
  staff: 'Staff costs',
  fixed_asset: 'Fixed assets (capitalised)',
}

/** The picker list: the common accounts first, then everything else by group and code. */
export function expenseAccountOptions(
  accounts: Array<Pick<LedgerAccount, 'code' | 'name' | 'type' | 'subtype'> & { archived?: boolean }>
): ExpenseAccountOption[] {
  const source = accounts.some((a) => a.type === 'expense') ? accounts : STANDARD_EXPENSE_ACCOUNTS
  const usable = source.filter(isExpenseAccount)
  const common = new Set<string>(COMMON_EXPENSE_CODES)
  const first = COMMON_EXPENSE_CODES.map((c) => usable.find((a) => a.code === c))
    .filter((a): a is NonNullable<typeof a> => a != null)
    .map((a) => ({ code: a.code, name: a.name, group: 'Most used' }))
  const rest = usable
    .filter((a) => !common.has(a.code))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => ({ code: a.code, name: a.name, group: GROUPS[a.subtype] ?? 'Other' }))
  return [...first, ...rest]
}

/** "6100 Software" style label for a code, from the options or the standard chart. */
export function expenseAccountLabel(code: string | null | undefined, options?: Array<{ code: string; name: string }>): string {
  if (!code) return ''
  const hit = options?.find((o) => o.code === code) ?? STANDARD_EXPENSE_ACCOUNTS.find((o) => o.code === code)
  return hit ? hit.name : code
}

/**
 * Turns what a caller sent (an account code, or an old category name) into an
 * account code. Null when it is neither.
 */
export function resolveExpenseAccount(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim().toLowerCase()
  if (!v) return null
  if (/^[0-9]{4}$/.test(v)) return v
  return LEGACY_CATEGORY_ACCOUNTS[v] ?? null
}

/** The account an expense posts to: its code, else its old category, else Other expenses. */
export function expenseAccountOf(e: { ledger_account_code?: string | null; category?: string | null }): string {
  return e.ledger_account_code || resolveExpenseAccount(e.category) || DEFAULT_EXPENSE_ACCOUNT
}
