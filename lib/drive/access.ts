import type { SupabaseClient } from '@supabase/supabase-js'
import { roleIsSeat } from '@/lib/auth/roles'
import type { UserRole } from '@/lib/types'
import type { DriveTarget } from '@/lib/drive/files'

const TABLES: Record<DriveTarget, string> = {
  account: 'accounts',
  contact: 'contacts',
  engagement: 'engagements',
  project: 'projects',
}

/**
 * Drive calls run as the service account, so access is checked here against
 * the caller's own Supabase client: if RLS lets them read the record, they may
 * use its folder. Seats (Fran, Freddie) can list, open and upload on the
 * records they can see; only non-seat logins can delete.
 */
export async function recordAccess(
  supabase: SupabaseClient,
  userId: string,
  target: DriveTarget,
  id: string
): Promise<{ visible: boolean; canDelete: boolean }> {
  const table = TABLES[target]
  const [{ data: row }, { data: profile }] = await Promise.all([
    supabase.from(table).select('id').eq('id', id).maybeSingle(),
    supabase.from('profiles').select('role').eq('id', userId).maybeSingle(),
  ])
  const role = (profile?.role as UserRole | undefined) ?? null
  return { visible: !!row, canDelete: !!row && !roleIsSeat(role) }
}
