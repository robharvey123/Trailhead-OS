import { redirect } from 'next/navigation'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'

/** Admin-only settings sections send everyone else to their own account page. */
export async function requireSettingsAdmin() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/settings/account')
  return { supabase, profile }
}
