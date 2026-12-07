'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile, requireAdmin, roleIsEmployee } from '@/lib/auth/roles'
import { disconnectFreeAgent } from '@/lib/freeagent/client'
import { revertCoworkActivity } from '@/lib/cowork-audit'

/** Revert a reversible Cowork activity row (invoice status, time entry, milestone gate). */
export async function revertCoworkActivityAction(formData: FormData): Promise<void> {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsEmployee(profile?.role)) return
  const id = String(formData.get('id') ?? '')
  if (!id) return
  await revertCoworkActivity(id)
  revalidatePath('/settings', 'layout')
}

/** Disconnect the FreeAgent accounting connection (admin only). */
export async function disconnectFreeAgentAction(): Promise<{ error?: string }> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Not authorised' }
  }
  try {
    await disconnectFreeAgent()
    revalidatePath('/settings', 'layout')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Failed to disconnect' }
  }
}

export type SettingsGroup = 'company' | 'signature' | 'invoice_terms' | 'bank' | 'vat' | 'year_end' | 'payroll'
export type SaveSettingsResult = { error?: string }

const SORT_CODE_RE = /^\d{2}-?\d{2}-?\d{2}$/
const ACCOUNT_NUMBER_RE = /^\d{8}$/

const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim() || null

/**
 * Build the columns one settings card writes. Each card owns a fixed set of
 * columns on the single os_company_settings row, so saving one card never
 * touches another card's fields.
 */
function columnsFor(group: SettingsGroup, formData: FormData): Record<string, unknown> | string {
  switch (group) {
    case 'company':
      return {
        company_name: text(formData, 'company_name') ?? 'Trailhead Holdings Ltd',
        address_line1: text(formData, 'address_line1'),
        address_line2: text(formData, 'address_line2'),
        city: text(formData, 'city'),
        postcode: text(formData, 'postcode'),
        country: text(formData, 'country'),
        company_email: text(formData, 'company_email'),
        company_number: text(formData, 'company_number'),
      }
    case 'signature':
      return { email_signature: text(formData, 'email_signature') }
    case 'invoice_terms': {
      const raw = String(formData.get('default_payment_terms_days') ?? '').trim()
      const days = raw === '' ? 14 : Number(raw)
      if (!Number.isInteger(days) || days < 0 || days > 365) return 'Payment terms must be a whole number of days between 0 and 365.'
      return { default_payment_terms_days: days, payment_terms: text(formData, 'payment_terms') }
    }
    case 'bank': {
      const sortCode = text(formData, 'bank_sort_code')
      const accountNumber = text(formData, 'bank_account_number')
      if (sortCode && !SORT_CODE_RE.test(sortCode)) return 'Sort code must be 6 digits, e.g. 12-34-56.'
      if (accountNumber && !ACCOUNT_NUMBER_RE.test(accountNumber)) return 'Account number must be 8 digits.'
      return {
        bank_name: text(formData, 'bank_name'),
        bank_account_name: text(formData, 'bank_account_name'),
        bank_sort_code: sortCode,
        bank_account_number: accountNumber,
        bank_iban: text(formData, 'bank_iban'),
        bank_bic: text(formData, 'bank_bic'),
      }
    }
    case 'vat': {
      const registered = formData.get('vat_registered') === 'on'
      const number = text(formData, 'vat_number')
      if (registered && !number) return 'Add the VAT number, or untick VAT registered.'
      return { vat_registered: registered, vat_number: number }
    }
    case 'year_end': {
      const month = Number(formData.get('year_end_month'))
      const day = Number(formData.get('year_end_day'))
      if (!Number.isInteger(month) || month < 1 || month > 12) return 'Pick a month.'
      const maxDay = new Date(Date.UTC(2024, month, 0)).getUTCDate()
      if (!Number.isInteger(day) || day < 1 || day > maxDay) return 'Pick a valid day for that month.'
      const start = text(formData, 'books_start_date')
      if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) return 'Books start must be a date.'
      return { year_end_month: month, year_end_day: day, books_start_date: start }
    }
    case 'payroll': {
      const paye = text(formData, 'paye_reference')?.toUpperCase() ?? null
      const office = text(formData, 'accounts_office_reference')?.toUpperCase() ?? null
      if (paye && !/^\d{3}\/[A-Z0-9]{1,10}$/.test(paye)) return 'Employer PAYE reference looks like 123/AB45678.'
      if (office && !/^\d{3}P[A-Z]\d{7}[0-9X]?$/.test(office)) return 'Accounts Office reference looks like 123PA00012345.'
      return {
        paye_reference: paye,
        accounts_office_reference: office,
        employment_allowance: formData.get('employment_allowance') === 'on',
      }
    }
  }
}

/** Save one settings card. Admin only. */
export async function saveSettings(group: SettingsGroup, formData: FormData): Promise<SaveSettingsResult> {
  const supabase = await createClient()
  try {
    await requireAdmin(supabase)
  } catch {
    return { error: 'Only an admin can change these settings.' }
  }
  const columns = columnsFor(group, formData)
  if (typeof columns === 'string') return { error: columns }

  const { error } = await supabase
    .from('os_company_settings')
    .upsert({ key: 'default', ...columns, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return { error: error.message }

  revalidatePath('/settings', 'layout')
  revalidatePath('/books', 'layout')
  return {}
}

export type ProfileState = { error?: string; success?: boolean }

/**
 * Updates the signed-in user's own full name. The single value is written to all
 * three identity stores so they never drift: people.full_name (the source of
 * truth), profiles.display_name, and auth.users user_metadata.full_name. Role is
 * intentionally NOT updatable here (RLS + a DB trigger also block self-elevation).
 */
export async function updateDisplayName(_prevState: ProfileState, formData: FormData): Promise<ProfileState> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const fullName = String(formData.get('full_name') ?? '').trim()
  if (!fullName) return { error: 'Full name is required' }

  // Find the linked person (if any) so we can update the source-of-truth row.
  const { data: profile } = await supabase.from('profiles').select('person_id').eq('id', user.id).maybeSingle()

  // Service role for the three writes — avoids RLS friction and keeps them cohesive.
  const admin = createAdminClient()
  const { error: profileErr } = await admin.from('profiles').update({ display_name: fullName }).eq('id', user.id)
  if (profileErr) return { error: profileErr.message }
  if (profile?.person_id) {
    const { error: personErr } = await admin.from('people').update({ full_name: fullName }).eq('id', profile.person_id)
    if (personErr) return { error: personErr.message }
  }
  const { error: authErr } = await admin.auth.admin.updateUserById(user.id, { user_metadata: { full_name: fullName } })
  if (authErr) return { error: authErr.message }

  revalidatePath('/settings', 'layout')
  revalidatePath('/my-work')
  return { success: true }
}
/** The profile card's save: same as updateDisplayName, in the shape SettingsForm calls. */
export async function saveProfile(formData: FormData): Promise<{ error?: string }> {
  const result = await updateDisplayName({}, formData)
  return result.error ? { error: result.error } : {}
}
