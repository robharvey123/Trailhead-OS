import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'

/**
 * The Build page is the owner's alone: it can redeploy and roll back
 * production. Admins, staff and seats are sent to the dashboard.
 */
export async function requireOwnerPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (profile?.role !== 'owner') redirect('/dashboard')
  return { supabase, profile }
}

/** Same check for server actions: throws instead of redirecting. */
export async function requireOwnerAction() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (profile?.role !== 'owner') throw new Error('Not authorised')
  return { supabase, profile }
}
