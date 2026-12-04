// Validation for the chart of accounts. Pure.

import type { AccountType } from './ledger'

export const SUBTYPES_BY_TYPE: Record<AccountType, string[]> = {
  asset: ['fixed_asset', 'current_asset', 'bank'],
  liability: ['current_liability', 'director', 'long_term_liability'],
  equity: ['share_capital', 'retained_earnings', 'dividends'],
  income: ['sales', 'other_income'],
  expense: ['cost_of_sales', 'overhead', 'staff', 'tax'],
}

export interface NewAccount {
  code: string
  name: string
  type: AccountType
  subtype: string
}

export function parseNewAccount(body: Record<string, unknown>): { ok: true; value: NewAccount } | { ok: false; error: string } {
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const type = typeof body.type === 'string' ? body.type : ''
  const subtype = typeof body.subtype === 'string' ? body.subtype : ''
  if (!/^[0-9]{4}$/.test(code)) return { ok: false, error: 'The code must be four digits' }
  if (!name) return { ok: false, error: 'Give the account a name' }
  if (!(type in SUBTYPES_BY_TYPE)) return { ok: false, error: 'Pick a type' }
  const t = type as AccountType
  if (!SUBTYPES_BY_TYPE[t].includes(subtype)) return { ok: false, error: 'Pick a group that fits the type' }
  if (subtype === 'bank') return { ok: false, error: 'Bank accounts are added when the bank is connected or a statement is imported' }
  return { ok: true, value: { code, name: name.slice(0, 120), type: t, subtype } }
}
