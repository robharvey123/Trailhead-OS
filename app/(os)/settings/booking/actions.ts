'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { parseBrandForm, parsePageForm, parseTypeForm, slugify } from '@/lib/booking/forms'
import { DEFAULT_BRANDS } from '@/lib/booking/types'
import { cancelBooking } from '@/lib/booking/flow'
import type { Booking } from '@/lib/booking/service'

const field = (form: FormData) => (k: string) => {
  const v = form.get(k)
  return typeof v === 'string' ? v : null
}

function friendly(message: string): string {
  if (/booking_(pages|types|brands)|bookings/.test(message) && /does not exist|schema cache/.test(message)) return 'Run the booking page SQL first'
  if (/duplicate key|unique/i.test(message)) return 'That link name is taken. Pick another'
  return message
}

async function owner() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
}

type Db = Awaited<ReturnType<typeof createClient>>

async function brandKeys(supabase: Db, userId: string): Promise<string[]> {
  const { data, error } = await supabase.from('booking_brands').select('key').eq('user_id', userId)
  if (error || !data?.length) return DEFAULT_BRANDS.map((b) => b.key)
  return data.map((b) => b.key as string)
}

/** The first time a brand is saved, put the three originals in too, so nothing goes missing. */
async function ensureBrands(supabase: Db, userId: string): Promise<string | null> {
  const { count, error } = await supabase.from('booking_brands').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  if (error) return friendly(error.message)
  if ((count ?? 0) > 0) return null
  const { error: insertError } = await supabase.from('booking_brands').insert(DEFAULT_BRANDS.map((b) => ({ ...b, user_id: userId })))
  return insertError ? friendly(insertError.message) : null
}

/** Add or rename a brand. A new brand's key is its first link name and never changes after. */
export async function saveBrand(form: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  const parsed = parseBrandForm(field(form))
  if ('error' in parsed) return parsed
  const seeded = await ensureBrands(supabase, user.id)
  if (seeded) return { error: seeded }
  const key = field(form)('key')
  if (key) {
    const { error } = await supabase.from('booking_brands').update(parsed.value).eq('user_id', user.id).eq('key', key)
    if (error) return { error: friendly(error.message) }
  } else {
    const { count } = await supabase.from('booking_brands').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    const { error } = await supabase
      .from('booking_brands')
      .insert({ ...parsed.value, key: slugify(parsed.value.link), user_id: user.id, sort_order: count ?? 0 })
    if (error) return { error: friendly(error.message) }
  }
  revalidatePath('/settings/booking')
  return {}
}

/** Remove a brand no call uses. */
export async function deleteBrand(key: string): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  const { count } = await supabase.from('booking_types').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('brand', key)
  if ((count ?? 0) > 0) return { error: 'Move or delete its calls first' }
  const seeded = await ensureBrands(supabase, user.id)
  if (seeded) return { error: seeded }
  const { error } = await supabase.from('booking_brands').delete().eq('user_id', user.id).eq('key', key)
  if (error) return { error: friendly(error.message) }
  revalidatePath('/settings/booking')
  return {}
}

export async function saveBookingPage(form: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  const parsed = parsePageForm(field(form))
  if ('error' in parsed) return parsed
  const { error } = await supabase
    .from('booking_pages')
    .upsert({ user_id: user.id, ...parsed.value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) return { error: friendly(error.message) }
  revalidatePath('/settings/booking')
  return {}
}

export async function saveBookingType(form: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  const type = parseTypeForm(field(form), await brandKeys(supabase, user.id))
  if ('error' in type) return type
  const id = field(form)('id')
  const row = { ...type.value, updated_at: new Date().toISOString() }
  const { error } = id
    ? await supabase.from('booking_types').update(row).eq('id', id).eq('user_id', user.id)
    : await supabase.from('booking_types').insert({ ...row, user_id: user.id, sort_order: Number(field(form)('sort_order') ?? 0) || 0 })
  if (error) return { error: friendly(error.message) }
  revalidatePath('/settings/booking')
  return {}
}

export async function deleteBookingType(id: string): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  const { error } = await supabase.from('booking_types').delete().eq('id', id).eq('user_id', user.id)
  if (error) return { error: friendly(error.message) }
  revalidatePath('/settings/booking')
  return {}
}

/** Cancel a guest's booking from the OS. They get an email; the calendar event goes. */
export async function cancelBookingAsOwner(id: string, reason: string): Promise<{ error?: string }> {
  const { supabase, user } = await owner()
  if (!user) return { error: 'Not signed in' }
  // Read through RLS first, so only the owner's own booking can be cancelled.
  const { data, error } = await supabase.from('bookings').select('*').eq('id', id).maybeSingle()
  if (error) return { error: friendly(error.message) }
  if (!data) return { error: 'Booking not found' }
  const result = await cancelBooking(data as Booking, 'owner', reason || null, null)
  revalidatePath('/settings/booking')
  return result
}
