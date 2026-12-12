import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * How retainers link to the rest of the OS:
 *
 *   engagement (commercials) ─┬─ project (delivery)
 *                             └─ retainer (monthly billing)
 *
 * A retainer carries engagement_id and, optionally, project_id. A project
 * under an engagement fills the engagement when it is left blank, so picking
 * either one links all three. Quotes carry the same pair and hand it to the
 * retainer an accepted proposal creates.
 */

export interface RetainerLinks {
  engagement_id: string | null
  project_id: string | null
}

/** Fill a blank engagement from the project's engagement. */
export async function resolveRetainerLinks(client: SupabaseClient, input: Partial<RetainerLinks>): Promise<RetainerLinks> {
  const project_id = input.project_id || null
  let engagement_id = input.engagement_id || null
  if (project_id && !engagement_id) {
    const { data } = await client.from('projects').select('engagement_id').eq('id', project_id).maybeSingle()
    engagement_id = (data?.engagement_id as string | null | undefined) ?? null
  }
  return { engagement_id, project_id }
}

/** Engagement and project names for a retainer, for its page and edit form. */
export async function loadRetainerLinkNames(
  client: SupabaseClient,
  links: Partial<RetainerLinks>
): Promise<{ engagement: { id: string; label: string } | null; project: { id: string; label: string } | null }> {
  const [eng, proj] = await Promise.all([
    links.engagement_id ? client.from('engagements').select('id, code, name').eq('id', links.engagement_id).maybeSingle() : Promise.resolve({ data: null }),
    links.project_id ? client.from('projects').select('id, name, title').eq('id', links.project_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const e = eng.data as { id: string; code: string | null; name: string } | null
  const p = proj.data as { id: string; name: string; title: string | null } | null
  return {
    engagement: e ? { id: e.id, label: e.code ? `${e.name} (${e.code})` : e.name } : null,
    project: p ? { id: p.id, label: p.title || p.name } : null,
  }
}
