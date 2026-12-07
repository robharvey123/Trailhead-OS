import { redirect } from 'next/navigation'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Settings' }

/**
 * /settings opens the first section. Old links back from Google and FreeAgent
 * land here with ?google= or ?freeagent=, so those go on to Integrations with
 * the query kept for the toast.
 */
export default async function SettingsIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') query.set(key, value)
  }
  if (query.has('google') || query.has('freeagent')) redirect(`/settings/integrations?${query.toString()}`)

  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  redirect(roleIsAdmin(profile?.role) ? '/settings/company' : '/settings/account')
}
