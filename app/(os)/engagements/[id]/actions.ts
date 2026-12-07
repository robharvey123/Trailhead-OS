'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { upsertEngagement } from '@/lib/db/engagements'
import { ENGAGEMENT_TYPE_LABELS, type EngagementInput, type EngagementType } from '@/lib/types'

export type EngagementSection = 'basics' | 'commercials' | 'term' | 'approvals' | 'notes'

const text = (fd: FormData, k: string) => {
  const v = fd.get(k)
  return typeof v === 'string' ? v.trim() : ''
}
const numOrNull = (fd: FormData, k: string): number | null => {
  const v = text(fd, k)
  if (v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`${k.replace(/_/g, ' ')} must be a number`)
  return n
}
const bool = (fd: FormData, k: string) => fd.get(k) === 'on'

/**
 * Saves one card of the engagement's Details tab. Each card writes only its own
 * columns, the same way the Settings cards do.
 */
export async function saveEngagementSection(id: string, section: EngagementSection, fd: FormData): Promise<{ error?: string }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { error: 'Signed out. Sign in again.' }

    const patch: EngagementInput = { id, name: '', start_date: '' }
    const p = patch as unknown as Record<string, unknown>
    delete p.name
    delete p.start_date

    if (section === 'basics') {
      const name = text(fd, 'name')
      if (!name) return { error: 'Name is required.' }
      const type = text(fd, 'engagement_type') as EngagementType
      if (!(type in ENGAGEMENT_TYPE_LABELS)) return { error: 'Choose a type.' }
      const internal = type.startsWith('internal')
      const endClient = text(fd, 'end_client_account_id')
      if (!internal && !endClient) return { error: 'Client engagements need an end client.' }
      p.name = name
      p.code = text(fd, 'code') || null
      p.engagement_type = type
      p.end_client_account_id = internal ? null : endClient
      p.billed_via_account_id = internal ? null : text(fd, 'billed_via_account_id') || null
    } else if (section === 'commercials') {
      const day = Number(text(fd, 'billing_month_start_day') || '1')
      if (!Number.isInteger(day) || day < 1 || day > 28) return { error: 'Billing month start day must be 1 to 28.' }
      p.currency = text(fd, 'currency') || 'GBP'
      p.retainer_amount_monthly = numOrNull(fd, 'retainer_amount_monthly')
      p.included_hours_monthly = numOrNull(fd, 'included_hours_monthly')
      p.day_rate = numOrNull(fd, 'day_rate')
      p.performance_fee_default = numOrNull(fd, 'performance_fee_default')
      p.billing_month_start_day = day
    } else if (section === 'term') {
      const start = text(fd, 'start_date')
      if (!start) return { error: 'Start date is required.' }
      const end = text(fd, 'end_date') || null
      if (end && end < start) return { error: 'End date is before the start date.' }
      p.start_date = start
      p.end_date = end
      p.notice_period_days = numOrNull(fd, 'notice_period_days')
      p.auto_renews = bool(fd, 'auto_renews')
      p.renewal_term_months = numOrNull(fd, 'renewal_term_months')
    } else if (section === 'approvals') {
      p.approval_thresholds = {
        hours_overage_hours: numOrNull(fd, 'hours_overage_hours') ?? 0,
        travel_amount_gbp: numOrNull(fd, 'travel_amount_gbp') ?? 0,
        slotting_fees_required: bool(fd, 'slotting_fees_required'),
        exhibition_required: bool(fd, 'exhibition_required'),
        third_party_costs_required: bool(fd, 'third_party_costs_required'),
      }
    } else if (section === 'notes') {
      p.notes = text(fd, 'notes') || null
    }

    await upsertEngagement(patch, supabase)
    revalidatePath(`/engagements/${id}`)
    revalidatePath('/engagements')
    return {}
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save' }
  }
}
