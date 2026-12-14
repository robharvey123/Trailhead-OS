import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPhone, whatsappPhone } from './phone'
import type { MessagingAccount } from './types'
import type { WahaSessionInfo } from './waha/client'

export async function accountByExternalId(supabase: SupabaseClient, externalId: string): Promise<MessagingAccount | null> {
  const { data } = await supabase.from('messaging_accounts').select('*').eq('external_account_id', externalId).maybeSingle()
  return (data as MessagingAccount | null) ?? null
}

/** Label, handle and own id from the WAHA session's 'me'. */
export function describeSession(session: Pick<WahaSessionInfo, 'me'> | null) {
  const meId = session?.me?.id ?? null
  const phone = whatsappPhone(meId)
  return {
    label: phone ? `WhatsApp ${formatPhone(phone)}` : 'WhatsApp',
    handle: phone,
    self_provider_id: phone ? `${phone.slice(1)}@c.us` : meId,
  }
}

/**
 * Whether this viewer can send WhatsApp from the OS. messaging_accounts is
 * owner-only under RLS, so with the viewer's own client a connected row only
 * comes back for the owner.
 */
export async function canSendWhatsApp(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase
    .from('messaging_accounts')
    .select('id')
    .eq('provider', 'waha')
    .eq('channel', 'whatsapp')
    .eq('status', 'connected')
    .limit(1)
  return (data?.length ?? 0) > 0
}

/** Whether the LinkedIn bridge (Chrome extension) is live for this viewer. Owner only under RLS, like the above. */
export async function linkedInBridgeLive(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase
    .from('messaging_accounts')
    .select('id')
    .eq('provider', 'extension')
    .eq('channel', 'linkedin')
    .eq('status', 'connected')
    .limit(1)
  return (data?.length ?? 0) > 0
}
