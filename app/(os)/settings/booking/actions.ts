'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { parsePageForm, parseTypeForm } from '@/lib/booking/forms'
import { cancelBooking } from '@/lib/booking/flow'
import type { Booking } from '@/lib/booking/service'

const field = (form: FormData) => (k: string) => {
  const v = form.get(k)
  return typeof v === 'string' ? v : null
}

function friendly(message: string): string {
  if (/booking_(pages|types)|bookings/.test(message) && /does not exist|schema cache/.test(message)) return 'Run the booking page SQL first'
  if (/duplicate key|unique/i.test(message)) return 'That link name is taken. Pick another'
  return message
}

async function owner() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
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
  const type = parseTypeForm(field(form))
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
