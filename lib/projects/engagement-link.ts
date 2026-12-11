import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Runs after a project's engagement link changes, so work rolls up to the
 * engagement it now sits under:
 *
 * - The project's client follows the engagement's end client (when the
 *   engagement has one). The project's own account only matters standalone.
 * - Tasks on the project move with it: those on no engagement, or on the
 *   previous one, take the new engagement (or none, when unlinked).
 * - Time entries on the project with no engagement are picked up by the new
 *   one. Time already on an engagement is never moved, because it may already
 *   sit in a billing month or on an invoice.
 *
 * Errors are returned, not thrown, so callers can report them alongside the
 * link itself (which has already been saved).
 */
export async function applyProjectEngagementLink(
  supabase: SupabaseClient,
  projectId: string,
  previousEngagementId: string | null,
  nextEngagementId: string | null
): Promise<{ error?: string }> {
  if (nextEngagementId) {
    const { data: eng, error: engError } = await supabase
      .from('engagements')
      .select('end_client_account_id')
      .eq('id', nextEngagementId)
      .maybeSingle()
    if (engError) return { error: engError.message }
    const endClient = (eng?.end_client_account_id as string | null | undefined) ?? null
    if (endClient) {
      const { error } = await supabase.from('projects').update({ account_id: endClient }).eq('id', projectId)
      if (error) return { error: error.message }
    }
  }

  if (previousEngagementId !== nextEngagementId) {
    const unassigned = await supabase
      .from('engagement_tasks')
      .update({ engagement_id: nextEngagementId })
      .eq('project_id', projectId)
      .is('engagement_id', null)
    if (unassigned.error) return { error: unassigned.error.message }
    if (previousEngagementId) {
      const moved = await supabase
        .from('engagement_tasks')
        .update({ engagement_id: nextEngagementId })
        .eq('project_id', projectId)
        .eq('engagement_id', previousEngagementId)
      if (moved.error) return { error: moved.error.message }
    }
  }

  if (nextEngagementId) {
    const { error } = await supabase
      .from('time_entries')
      .update({ engagement_id: nextEngagementId })
      .eq('project_id', projectId)
      .is('engagement_id', null)
    if (error) return { error: error.message }
  }
  return {}
}
