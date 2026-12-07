// Database side of the expense account list.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AccountType } from './ledger'
import { expenseAccountOptions, isExpenseAccount, resolveExpenseAccount, type ExpenseAccountOption } from './expense-accounts'

interface Row {
  code: string
  name: string
  type: AccountType
  subtype: string
  archived: boolean
}

/** The picker list, from the chart of accounts (or the standard list before the ledger migration). */
export async function listExpenseAccountOptions(supabase: SupabaseClient): Promise<ExpenseAccountOption[]> {
  const { data, error } = await supabase.from('ledger_accounts').select('code, name, type, subtype, archived').order('code')
  return expenseAccountOptions(error ? [] : ((data ?? []) as Row[]))
}

/**
 * Turns what a caller sent (account code or old category name) into a code a
 * cost can go to. Returns the code, or an error message.
 */
export async function checkExpenseAccount(
  supabase: SupabaseClient,
  value: unknown
): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const code = resolveExpenseAccount(value)
  if (!code) return { ok: false, error: 'Choose an account for the cost.' }
  const { data, error } = await supabase
    .from('ledger_accounts')
    .select('code, name, type, subtype, archived')
    .eq('code', code)
    .maybeSingle<Row>()
  if (error) return { ok: true, code }
  if (!data) return { ok: false, error: `Account ${code} is not in the chart of accounts.` }
  if (!isExpenseAccount(data)) return { ok: false, error: `${data.code} ${data.name} is not an account a cost can be coded to.` }
  return { ok: true, code }
}
