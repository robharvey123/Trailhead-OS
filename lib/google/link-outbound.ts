import type { SupabaseClient } from '@supabase/supabase-js'
import { buildAutolinkMaps, determineLink, parseAddressList } from './autolink'

/**
 * Account and contact for an email the OS sends itself.
 *
 * Gmail sync links mail as it ingests it, but a message the OS sent is already
 * in email_logs by then, so sync skips it and it would stay unlinked: no feed
 * entry on the contact, no "last touched". Callers that know the record pass
 * it; otherwise this resolves the link the same way sync does:
 *   1. a linked earlier message in the same Gmail thread
 *   2. a recipient whose address is a contact's email
 *   3. an unambiguous account domain
 * Never throws: a lookup failure leaves the message unlinked, as before.
 */
export async function linkOutboundEmail(
  supabase: SupabaseClient,
  opts: {
    accountId?: string | null
    contactId?: string | null
    threadId?: string | null
    to?: string | string[] | null
    cc?: string | string[] | null
    selfEmails?: string[]
  },
): Promise<{ account_id: string | null; contact_id: string | null }> {
  let account_id = opts.accountId ?? null
  let contact_id = opts.contactId ?? null
  if (account_id && contact_id) return { account_id, contact_id }

  try {
    // A contact given without its account: fill the account from the contact.
    if (contact_id && !account_id) {
      const { data } = await supabase.from('contacts').select('account_id').eq('id', contact_id).maybeSingle()
      account_id = (data?.account_id as string | null | undefined) ?? null
      return { account_id, contact_id }
    }

    if (opts.threadId) {
      const { data } = await supabase
        .from('email_logs')
        .select('account_id, contact_id')
        .eq('gmail_thread_id', opts.threadId)
        .or('contact_id.not.is.null,account_id.not.is.null')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (data && (!account_id || data.account_id === account_id)) {
        return {
          account_id: account_id ?? ((data.account_id as string | null) ?? null),
          contact_id: (data.contact_id as string | null) ?? null,
        }
      }
    }

    const list = (v: string | string[] | null | undefined) =>
      Array.isArray(v) ? v.flatMap((x) => parseAddressList(x)) : parseAddressList(v ?? '')
    const addresses = [...list(opts.to), ...list(opts.cc)]
    if (!addresses.length) return { account_id, contact_id }

    const [{ data: contacts }, { data: accounts }] = await Promise.all([
      supabase
        .from('contacts')
        .select('id, email, account_id')
        .neq('status', 'archived')
        .or(addresses.map((a) => `email.ilike.${a.replace(/[,()]/g, '')}`).join(',')),
      account_id
        ? Promise.resolve({ data: [] as Array<{ id: string; website: string | null; email_contact: string | null }> })
        : supabase.from('accounts').select('id, website, email_contact').eq('record_type', 'sales'),
    ])
    const maps = buildAutolinkMaps(
      (contacts ?? []) as Array<{ id: string; email: string | null; account_id: string | null }>,
      (accounts ?? []) as Array<{ id: string; website: string | null; email_contact: string | null }>,
      opts.selfEmails ?? [],
    )
    const link = determineLink(addresses, maps)
    if (account_id) {
      // Only take a contact that belongs to the account the caller named.
      if (link.contact_id && (!link.account_id || link.account_id === account_id)) contact_id = link.contact_id
      return { account_id, contact_id }
    }
    return { account_id: link.account_id, contact_id: link.contact_id }
  } catch {
    return { account_id, contact_id }
  }
}
