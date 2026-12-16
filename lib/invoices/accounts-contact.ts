import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account, Contact } from '@/lib/types'

/**
 * The account's accounts contact (who receives invoices), or null when none
 * is set or the contact has moved to another account.
 */
export async function loadAccountsContact(
  account: Pick<Account, 'id' | 'accounts_contact_id'> | null | undefined,
  client: SupabaseClient
): Promise<Contact | null> {
  if (!account?.accounts_contact_id) return null
  const { data } = await client.from('contacts').select('*').eq('id', account.accounts_contact_id).maybeSingle()
  const contact = (data as Contact | null) ?? null
  if (contact && contact.account_id && contact.account_id !== account.id) return null
  return contact
}
