// Bank lines explained straight to a ledger account.

import type { SupabaseClient } from '@supabase/supabase-js'

/** Accounts the automatic postings own. A bank line is never explained to them. */
export const NOT_FOR_EXPLAINING = new Set(['1100', '1250', '1299', '3100', '9999'])

/** Null when the code is fine to explain a bank line to, else the reason it is not. */
export async function checkExplainAccount(supabase: SupabaseClient, code: string | null): Promise<string | null> {
  if (!code) return 'Choose an account.'
  if (NOT_FOR_EXPLAINING.has(code)) return 'That account is filled in automatically. Choose another.'
  const { data, error } = await supabase.from('ledger_accounts').select('code, archived, bank_account_id').eq('code', code).maybeSingle<{
    code: string
    archived: boolean
    bank_account_id: string | null
  }>()
  if (error) return 'Run the ledger migration first.'
  if (!data || data.archived) return 'That account does not exist.'
  if (data.bank_account_id) return 'For a move between your own accounts, use 1290 Transfers between own accounts.'
  return null
}
