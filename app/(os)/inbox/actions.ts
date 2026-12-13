'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import {
  lookUpContactOnline,
  prepareContactFromEmail,
  saveContactFromEmail,
  type ContactDraft,
  type LookupResult,
  type PrepareResult,
  type SaveInput,
} from '@/lib/crm/contact-from-email'

type Result<T> = { error: string } | ({ error?: undefined } & T)

/** Add to CRM is owner/admin only, like linking mail to accounts. */
async function owner() {
  const supabase = (await createClient()) as unknown as SupabaseClient
  const profile = await getCurrentProfile(supabase).catch(() => null)
  if (!profile) throw new Error('Please sign in again')
  if (!roleIsAdmin(profile.role)) throw new Error('Only the owner can add contacts from Mail')
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, profile, email: user?.email ?? null, admin: createAdminClient() as unknown as SupabaseClient }
}

const fail = (e: unknown) => ({ error: e instanceof Error ? e.message : 'Something went wrong' })

/** Read the sender's details out of the thread and check the CRM for them. */
export async function prepareContactFromThread(threadId: string, email: string | null = null): Promise<Result<{ prepared: PrepareResult }>> {
  try {
    const me = await owner()
    // Make sure the caller can see this thread through their own client first.
    const { data } = await me.supabase.from('email_logs').select('id').eq('gmail_thread_id', threadId).limit(1)
    if (!data?.length) return { error: 'That email is not in your Mail' }
    return { prepared: await prepareContactFromEmail(me.supabase, me.admin, threadId, email, me.email) }
  } catch (e) {
    return fail(e)
  }
}

/** People Data Labs, then web search: job title, LinkedIn, company facts. */
export async function lookUpContact(
  threadId: string,
  input: Pick<ContactDraft, 'email' | 'name' | 'company' | 'role' | 'product_slug'>
): Promise<Result<{ lookup: LookupResult }>> {
  try {
    const me = await owner()
    const { data } = await me.supabase.from('email_logs').select('id').eq('gmail_thread_id', threadId).limit(1)
    if (!data?.length) return { error: 'That email is not in your Mail' }
    return { lookup: await lookUpContactOnline(me.admin, threadId, input) }
  } catch (e) {
    return fail(e)
  }
}

export async function saveContactFromThread(input: SaveInput): Promise<Result<{ contact_id: string; account_id: string | null; account_name: string | null }>> {
  try {
    const me = await owner()
    const { data } = await me.supabase.from('email_logs').select('id').eq('gmail_thread_id', input.threadId).limit(1)
    if (!data?.length) return { error: 'That email is not in your Mail' }
    const res = await saveContactFromEmail(me.admin, me.profile.id, input)
    let accountName: string | null = null
    if (res.account_id) {
      const { data: acc } = await me.admin.from('accounts').select('name').eq('id', res.account_id).maybeSingle()
      accountName = (acc?.name as string | undefined) ?? null
    }
    revalidatePath('/inbox')
    revalidatePath('/crm/contacts')
    revalidatePath('/crm/leads')
    return { contact_id: res.contact_id, account_id: res.account_id, account_name: accountName }
  } catch (e) {
    return fail(e)
  }
}
