import { redirect } from 'next/navigation'
import { getCurrentProfile, roleIsAdmin, roleIsEmployee } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import type { Db } from '@/lib/agents/service'

/** Session client and access for /agents pages. Members (owner, admin, employee) only. */
export async function agentsPageContext() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')
  if (!roleIsEmployee(profile.role)) redirect('/dashboard')
  return { db: supabase as unknown as Db, profile, isAdmin: roleIsAdmin(profile.role) }
}

/** Shown in place of a page when the agent tables are not there yet. */
export const NOT_READY = 'The Agents tables are not set up yet. Run the agent control plane SQL in Supabase, then reload.'
