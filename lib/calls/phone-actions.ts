'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

export type PhoneLogResult = { ok: true } | { ok: false; error: string }

const MAX_NOTE = 4000

/**
 * Log a phone call made from the user's own phone onto a contact's (or an
 * account's) timeline. Sales-list contacts log through the sales outcome
 * logger instead, which also moves the pipeline stage. RLS decides who may
 * write: seats can only touch contacts on their own lists.
 */
export async function logPhoneCall(input: {
  contactId?: string | null
  accountId?: string | null
  label: string
  via?: 'phone' | 'whatsapp'
  durationSeconds?: number | null
  note?: string
  connected: boolean
}): Promise<PhoneLogResult> {
  if (!input.contactId && !input.accountId) return { ok: false, error: 'Nothing to log the call against.' }
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Not signed in.' }

  const note = (input.note ?? '').trim()
  if (note.length > MAX_NOTE) return { ok: false, error: `Notes are limited to ${MAX_NOTE} characters.` }
  const secs = input.durationSeconds && input.durationSeconds > 0 ? Math.min(Math.round(input.durationSeconds), 21600) : null
  const mins = secs ? Math.max(1, Math.round(secs / 60)) : null
  const kind = input.via === 'whatsapp' ? 'WhatsApp call' : 'Phone call'
  const subject = input.connected ? `${kind}${mins ? ` (${mins} min)` : ''}` : `${kind}, no answer`

  const { error } = await supabase.from('touchpoints').insert({
    contact_id: input.contactId ?? null,
    account_id: input.accountId ?? null,
    type: 'call',
    subject,
    body: note || null,
    occurred_at: new Date(Date.now() - (secs ?? 0) * 1000).toISOString(),
  })
  if (error) return { ok: false, error: 'Could not save the call. You may not have access to this record.' }

  if (input.contactId) {
    revalidatePath(`/crm/contacts/${input.contactId}`)
    revalidatePath(`/sales/contacts/${input.contactId}`)
  }
  if (input.accountId) revalidatePath(`/crm/accounts/${input.accountId}`)
  return { ok: true }
}
