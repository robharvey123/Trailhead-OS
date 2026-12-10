import type { SupabaseClient } from '@supabase/supabase-js'
import { getCallEligibility, type CallEligibilityReason } from '@/lib/outreach/call-eligibility'

export interface PhoneCallPolicy {
  /** On a sales list: log with the outcome codes, and only call when CTPS-clear. */
  salesScope: boolean
  callable: boolean
  reason: CallEligibilityReason | null
}

const BLOCKED_COPY: Partial<Record<CallEligibilityReason, string>> = {
  do_not_call: 'Marked do not call',
  unsubscribed: 'Unsubscribed',
  bounced: 'Email bounced, check the record',
  ctps_registered: 'On the CTPS register',
  unscreened: 'Not CTPS screened yet',
  ctps_stale: 'CTPS screen out of date',
}

export function blockedCallCopy(reason: CallEligibilityReason | null): string {
  return (reason && BLOCKED_COPY[reason]) || 'Not cleared to call'
}

/**
 * Whether the signed-in user may dial this contact from Trailhead. Sales-list
 * contacts follow the CTPS rule (fail closed); everyone else can be called.
 */
export async function getPhoneCallPolicy(supabase: SupabaseClient, contactId: string): Promise<PhoneCallPolicy> {
  const { data: inScope, error } = await supabase.rpc('contact_in_sales_scope', { p_contact_id: contactId })
  if (error) return { salesScope: false, callable: true, reason: null }
  if (inScope !== true) return { salesScope: false, callable: true, reason: null }
  try {
    const row = (await getCallEligibility(supabase, [contactId])).get(contactId)
    return { salesScope: true, callable: row?.eligible === true, reason: row?.reason ?? 'unscreened' }
  } catch {
    return { salesScope: true, callable: false, reason: null }
  }
}
