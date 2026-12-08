import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { canUse, getAccessFor, type ModuleKey, type SeatAccess } from '@/lib/auth/access'

/**
 * Server pages: the signed-in user's access, redirecting a seat to its
 * dashboard when every listed module is switched off. RLS already returns nothing in
 * that case; this keeps the page from rendering empty.
 */
export async function requireModule(keys: ModuleKey | ModuleKey[], fallback = '/sales/dashboard'): Promise<SeatAccess> {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')
  const access = await getAccessFor(supabase, profile.id, profile.role)
  const list = Array.isArray(keys) ? keys : [keys]
  if (!list.some((k) => canUse(access.modules, k))) redirect(fallback)
  return access
}
