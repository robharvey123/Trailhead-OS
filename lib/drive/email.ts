import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import type { DriveTarget } from '@/lib/drive/files'

/** A record's Drive folder offered in the email Drive picker. */
export type ComposeDriveScope = { target: DriveTarget; id: string; label: string; kind: string; hasFolder?: boolean }

const KIND: Record<DriveTarget, string> = { contact: 'Person', account: 'Account', engagement: 'Engagement', project: 'Project' }
const CLOSED_ENGAGEMENT = ['Completed', 'Terminated']
const CLOSED_PROJECT = ['completed', 'cancelled']

/**
 * Folders worth offering first when attaching to an email: the recipients
 * (CRM contacts by email), their accounts, and those accounts' open
 * engagements and projects, plus projects the recipients are linked to.
 *
 * Records are read with the caller's own client, so RLS decides what a seat
 * sees. Only records that already have a Drive folder are returned: opening
 * the picker never makes folders. Saving an email attachment passes
 * includeWithoutFolder, since the folder is made on save (sorted after the
 * ones that already exist).
 */
export async function composeDriveScopes(
  supabase: SupabaseClient,
  emails: string[],
  accountId: string | null,
  opts: { includeWithoutFolder?: boolean } = {}
): Promise<ComposeDriveScope[]> {
  const cleanEmails = Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@')))).slice(0, 20)

  const contacts: Array<{ id: string; name: string; account_id: string | null }> = []
  if (cleanEmails.length) {
    // ilike so a contact saved as "Sarah@BrightFire…" still matches. Values are
    // quoted for PostgREST; addresses with quotes, commas or brackets are skipped.
    const ors = cleanEmails.filter((e) => !/["\\,()%]/.test(e)).map((e) => `email.ilike."${e}"`).join(',')
    const { data } = ors ? await supabase.from('contacts').select('id, name, account_id').or(ors).limit(20) : { data: [] }
    contacts.push(...((data ?? []) as typeof contacts))
  }

  const accountIds = Array.from(new Set([accountId, ...contacts.map((c) => c.account_id)].filter((x): x is string => !!x)))
  const contactIds = contacts.map((c) => c.id)

  const [accountsRes, engagementsRes, projectsByAccount, projectLinks] = await Promise.all([
    accountIds.length ? supabase.from('accounts').select('id, name').in('id', accountIds) : Promise.resolve({ data: [] }),
    accountIds.length
      ? supabase
          .from('engagements')
          .select('id, code, name, status, end_client_account_id, billed_via_account_id')
          .or(`end_client_account_id.in.(${accountIds.join(',')}),billed_via_account_id.in.(${accountIds.join(',')})`)
          .limit(30)
      : Promise.resolve({ data: [] }),
    accountIds.length
      ? supabase.from('projects').select('id, name, title, status').in('account_id', accountIds).limit(30)
      : Promise.resolve({ data: [] }),
    contactIds.length
      ? supabase.from('project_contacts').select('project_id').in('contact_id', contactIds).limit(30)
      : Promise.resolve({ data: [] }),
  ])

  const linkedProjectIds = ((projectLinks.data ?? []) as Array<{ project_id: string }>).map((r) => r.project_id)
  const knownProjectIds = new Set(((projectsByAccount.data ?? []) as Array<{ id: string }>).map((p) => p.id))
  const extraProjectIds = linkedProjectIds.filter((id) => !knownProjectIds.has(id))
  const extraProjects = extraProjectIds.length
    ? ((await supabase.from('projects').select('id, name, title, status').in('id', extraProjectIds)).data ?? [])
    : []

  const candidates: ComposeDriveScope[] = []
  for (const c of contacts) candidates.push({ target: 'contact', id: c.id, label: c.name, kind: KIND.contact })
  for (const a of (accountsRes.data ?? []) as Array<{ id: string; name: string }>) {
    candidates.push({ target: 'account', id: a.id, label: a.name, kind: KIND.account })
  }
  const engagements = ((engagementsRes.data ?? []) as Array<{ id: string; code: string | null; name: string; status: string }>)
    .sort((x, y) => Number(CLOSED_ENGAGEMENT.includes(x.status)) - Number(CLOSED_ENGAGEMENT.includes(y.status)))
  for (const e of engagements) {
    candidates.push({ target: 'engagement', id: e.id, label: e.code ? `${e.code} - ${e.name}` : e.name, kind: KIND.engagement })
  }
  const projects = ([...(projectsByAccount.data ?? []), ...extraProjects] as Array<{ id: string; name: string; title: string | null; status: string }>)
    .sort((x, y) => Number(CLOSED_PROJECT.includes(x.status)) - Number(CLOSED_PROJECT.includes(y.status)))
  for (const p of projects) candidates.push({ target: 'project', id: p.id, label: p.title || p.name, kind: KIND.project })

  if (!candidates.length) return []

  // Keep only records that already have a folder.
  const { data: folders } = await createServiceClient()
    .from('drive_folders')
    .select('entity_type, entity_id')
    .in('entity_id', Array.from(new Set(candidates.map((c) => c.id))))
  const has = new Set(((folders ?? []) as Array<{ entity_type: string; entity_id: string }>).map((f) => `${f.entity_type}:${f.entity_id}`))
  const seen = new Set<string>()
  const kept = candidates.filter((c) => {
    const key = `${c.target}:${c.id}`
    if (seen.has(key)) return false
    if (!has.has(key) && !opts.includeWithoutFolder) return false
    seen.add(key)
    return true
  })
  if (!opts.includeWithoutFolder) return kept
  // Stable sort: records with a folder first, each group keeping its order.
  return kept
    .map((c, i) => ({ c, i, rank: has.has(`${c.target}:${c.id}`) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ c }) => ({ ...c, hasFolder: has.has(`${c.target}:${c.id}`) }))
}
