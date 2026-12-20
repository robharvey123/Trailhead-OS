import { redirect } from 'next/navigation'
import { getCurrentProfile, roleIsAdmin, roleIsEmployee } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { londonDateTime } from '@/lib/agents/format'
import { approverAgentIds, getControlsRow, type Db } from '@/lib/agents/service'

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

/**
 * Pause state and the viewer's approver rights for the run controls. Fails
 * soft (not paused, no rights) if the run controls SQL is not applied yet, so
 * the rest of the page still loads.
 */
export async function runControlsContext(db: Db, userId: string) {
  const [row, approverIds] = await Promise.all([
    getControlsRow(db).catch(() => null),
    approverAgentIds(db, userId).catch(() => new Set<string>()),
  ])
  let pausedBy = 'Claude, through the API'
  if (row?.all_paused && row.paused_by) {
    const { data } = await db.from('profiles').select('display_name').eq('id', row.paused_by).maybeSingle()
    pausedBy = (data as { display_name: string | null } | null)?.display_name ?? 'an approver'
  }
  return {
    ready: !!row,
    allPaused: !!row?.all_paused,
    pausedBy,
    pausedAt: row?.paused_at ? londonDateTime(row.paused_at) : '',
    reason: row?.all_paused ? row.reason : null,
    approverIds,
    /** Pause all and Resume all: an approver for at least one agent. */
    canControl: !!row && approverIds.size > 0,
  }
}

