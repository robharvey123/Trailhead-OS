import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPhone, whatsappPhone } from './phone'
import { CHANNEL_LABELS, type MessagingAccount, type MessagingChannel } from './types'
import { getAccount } from './unipile/client'

export async function accountByExternalId(supabase: SupabaseClient, externalId: string): Promise<MessagingAccount | null> {
  const { data } = await supabase.from('messaging_accounts').select('*').eq('external_account_id', externalId).maybeSingle()
  return (data as MessagingAccount | null) ?? null
}

/** Label, handle and own id from Unipile's account record. Best effort. */
export async function describeAccount(channel: MessagingChannel, externalId: string) {
  try {
    const a = await getAccount(externalId)
    const im = a.connection_params?.im ?? {}
    const phone = channel === 'whatsapp' ? whatsappPhone(im.phone_number ?? a.name ?? null) : null
    const handle = phone ?? im.username ?? a.name ?? null
    const selfId = channel === 'whatsapp' && phone ? `${phone.slice(1)}@s.whatsapp.net` : im.id ?? null
    return {
      label: `${CHANNEL_LABELS[channel]}${handle ? ` ${phone ? formatPhone(phone) : handle}` : ''}`,
      handle,
      self_provider_id: selfId,
    }
  } catch {
    return { label: CHANNEL_LABELS[channel], handle: null, self_provider_id: null }
  }
}
