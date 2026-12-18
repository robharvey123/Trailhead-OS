import type { SupabaseClient } from '@supabase/supabase-js'
import Papa from 'papaparse'
import { normaliseLinkedInUrl } from '@/lib/leads/detect'
import { linkedinKey } from '@/lib/messaging/linkedin/keys'
import { syncContactsLinkedIn } from '@/lib/messaging/record-sync'
import {
  AUTO_APPLY,
  connectedOn,
  connectionsCsvBody,
  matchContacts,
  type MatchContact,
  type NetworkPerson,
  type ParsedConnection,
} from './linkedin-match'

/**
 * Rob's LinkedIn network (linkedin_connections) and the contact matches made
 * from it (contact_linkedin_suggestions). Service-role client only: callers
 * check the owner first. No LinkedIn search and no web lookups: only people
 * Rob is already connected to.
 */

export function canonicalProfileUrl(raw: string | null | undefined): string | null {
  const key = linkedinKey(normaliseLinkedInUrl(raw) ?? raw)
  return key ? `https://www.linkedin.com/in/${encodeURIComponent(key)}` : null
}

const PAGE = 1000
const CHUNK = 500

async function allRows<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Store people from one page of the extension's connections list. */
export async function saveExtensionConnections(service: SupabaseClient, people: ParsedConnection[]): Promise<number> {
  const now = new Date().toISOString()
  const rows = people
    .map((p) => {
      const profile_url = canonicalProfileUrl(`https://www.linkedin.com/in/${p.public_id}`)
      if (!profile_url) return null
      const full = [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || null
      return {
        profile_url,
        public_id: p.public_id,
        member_id: p.member_id,
        first_name: p.first_name,
        last_name: p.last_name,
        full_name: full,
        headline: p.headline,
        source: 'extension',
        updated_at: now,
      }
    })
    .filter((r): r is NonNullable<typeof r> => !!r)
  if (!rows.length) return 0
  const { error } = await service.from('linkedin_connections').upsert(rows, { onConflict: 'profile_url' })
  if (error) throw new Error(error.message)
  // When they connected, where LinkedIn said (kept separately so a page without dates never blanks it).
  for (const p of people) {
    if (!p.connected_at) continue
    const url = canonicalProfileUrl(`https://www.linkedin.com/in/${p.public_id}`)
    if (url) await service.from('linkedin_connections').update({ connected_at: p.connected_at }).eq('profile_url', url).is('connected_at', null)
  }
  return rows.length
}

/** Import LinkedIn's Connections.csv export. Returns how many people were read. */
export async function importConnectionsCsv(service: SupabaseClient, text: string): Promise<{ read: number; skipped: number }> {
  const body = connectionsCsvBody(text)
  if (!body) throw new Error("That doesn't look like LinkedIn's Connections.csv (no First Name / URL header).")
  const parsed = Papa.parse<Record<string, string>>(body, { header: true, skipEmptyLines: true })
  const now = new Date().toISOString()
  let skipped = 0
  const rows = parsed.data
    .map((r) => {
      const profile_url = canonicalProfileUrl(r['URL'])
      if (!profile_url) {
        skipped++
        return null
      }
      const first = r['First Name']?.trim() || null
      const last = r['Last Name']?.trim() || null
      return {
        profile_url,
        public_id: linkedinKey(profile_url),
        first_name: first,
        last_name: last,
        full_name: [first, last].filter(Boolean).join(' ') || null,
        email: r['Email Address']?.trim().toLowerCase() || null,
        company: r['Company']?.trim() || null,
        position: r['Position']?.trim() || null,
        connected_at: connectedOn(r['Connected On']),
        source: 'csv',
        updated_at: now,
      }
    })
    .filter((r): r is NonNullable<typeof r> => !!r)
  // One row per profile, last one wins.
  const unique = [...new Map(rows.map((r) => [r.profile_url, r])).values()]
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { error } = await service.from('linkedin_connections').upsert(unique.slice(i, i + CHUNK), { onConflict: 'profile_url' })
    if (error) throw new Error(error.message)
  }
  return { read: unique.length, skipped }
}

export interface MatchRunResult {
  /** Contacts given a LinkedIn URL straight away (same email, or same name and company). */
  linked: number
  /** New possible matches waiting for a yes or no. */
  suggested: number
}

/**
 * Match every contact without a LinkedIn URL against the stored network.
 * Sure matches set contacts.linkedin_url (only where it is empty); the rest
 * become pending suggestions. A profile already on a contact, or one Rob said
 * no to for that contact, is never suggested again.
 */
export async function matchContactsToConnections(service: SupabaseClient): Promise<MatchRunResult> {
  type ContactRow = { id: string; name: string | null; email: string | null; company: string | null; linkedin_url: string | null; account: { name: string | null } | null }
  const [contacts, people, decided] = await Promise.all([
    allRows<ContactRow>((a, b) => service.from('contacts').select('id, name, email, company, linkedin_url, account:accounts!account_id(name)').is('merged_into', null).order('id').range(a, b)),
    allRows<NetworkPerson>((a, b) =>
      service.from('linkedin_connections').select('profile_url, full_name, first_name, last_name, headline, company, position, email').order('profile_url').range(a, b)
    ),
    allRows<{ contact_id: string; profile_url: string }>((a, b) =>
      service.from('contact_linkedin_suggestions').select('contact_id, profile_url').order('id').range(a, b)
    ),
  ])

  const taken = new Set<string>()
  const open: MatchContact[] = []
  for (const c of contacts) {
    const url = canonicalProfileUrl(c.linkedin_url)
    if (url) taken.add(url)
    else if (!c.linkedin_url?.trim()) open.push({ id: c.id, name: c.name, email: c.email, company: c.company, account_name: c.account?.name ?? null })
  }
  const already = new Set(decided.map((d) => `${d.contact_id} ${d.profile_url}`))
  const matches = matchContacts(open, people, { taken }).filter((m) => !already.has(`${m.contact_id} ${m.profile_url}`))

  const result: MatchRunResult = { linked: 0, suggested: 0 }
  const linkedIds: string[] = []
  const now = new Date().toISOString()
  for (const m of matches) {
    const auto = AUTO_APPLY.has(m.confidence)
    if (auto) {
      const { data, error } = await service.from('contacts').update({ linkedin_url: m.profile_url }).eq('id', m.contact_id).or('linkedin_url.is.null,linkedin_url.eq.').select('id')
      if (error || !data?.length) continue
      linkedIds.push(m.contact_id)
      result.linked++
    } else {
      result.suggested++
    }
    await service.from('contact_linkedin_suggestions').upsert(
      {
        contact_id: m.contact_id,
        profile_url: m.profile_url,
        name: m.name,
        headline: m.headline,
        source: 'connections',
        confidence: m.confidence,
        reason: m.reason,
        status: auto ? 'accepted' : 'pending',
        auto,
        decided_at: auto ? now : null,
      },
      { onConflict: 'contact_id,profile_url', ignoreDuplicates: true }
    )
  }
  if (linkedIds.length) await syncContactsLinkedIn(service, linkedIds)
  return result
}

/** Yes or no to a suggested profile. A yes fills the contact's LinkedIn URL and drops its other suggestions. */
export async function decideSuggestion(service: SupabaseClient, id: string, accept: boolean): Promise<{ contactId: string }> {
  const { data, error } = await service.from('contact_linkedin_suggestions').select('id, contact_id, profile_url, status').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  const s = data as { id: string; contact_id: string; profile_url: string; status: string } | null
  if (!s) throw new Error('Suggestion not found')
  const now = new Date().toISOString()
  if (!accept) {
    await service.from('contact_linkedin_suggestions').update({ status: 'rejected', decided_at: now }).eq('id', id)
    return { contactId: s.contact_id }
  }
  const { error: upErr } = await service.from('contacts').update({ linkedin_url: s.profile_url }).eq('id', s.contact_id)
  if (upErr) throw new Error(upErr.message)
  await service.from('contact_linkedin_suggestions').update({ status: 'accepted', decided_at: now }).eq('id', id)
  await service
    .from('contact_linkedin_suggestions')
    .update({ status: 'rejected', decided_at: now })
    .eq('contact_id', s.contact_id)
    .eq('status', 'pending')
    .neq('id', id)
  // The same profile is no longer free for anyone else.
  await service.from('contact_linkedin_suggestions').update({ status: 'rejected', decided_at: now }).eq('profile_url', s.profile_url).eq('status', 'pending')
  await syncContactsLinkedIn(service, [s.contact_id])
  return { contactId: s.contact_id }
}

export interface LinkedInMatchSummary {
  connections: number
  autoLinked: number
  pending: Array<{
    id: string
    contact_id: string
    contact_name: string | null
    contact_company: string | null
    profile_url: string
    name: string | null
    headline: string | null
    confidence: string
    reason: string | null
  }>
  pendingTotal: number
}

export async function linkedInMatchSummary(service: SupabaseClient, limit = 30): Promise<LinkedInMatchSummary> {
  const [conns, autos, pending] = await Promise.all([
    service.from('linkedin_connections').select('id', { count: 'exact', head: true }),
    service.from('contact_linkedin_suggestions').select('id', { count: 'exact', head: true }).eq('auto', true).eq('status', 'accepted'),
    service
      .from('contact_linkedin_suggestions')
      .select('id, contact_id, profile_url, name, headline, confidence, reason, contacts(name, company)', { count: 'exact' })
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(500),
  ])
  type Row = {
    id: string
    contact_id: string
    profile_url: string
    name: string | null
    headline: string | null
    confidence: string
    reason: string | null
    contacts: { name: string | null; company: string | null } | null
  }
  const rank: Record<string, number> = { medium: 0, low: 1 }
  const rows = ((pending.data ?? []) as unknown as Row[]).sort((a, b) => (rank[a.confidence] ?? 2) - (rank[b.confidence] ?? 2))
  return {
    connections: conns.count ?? 0,
    autoLinked: autos.count ?? 0,
    pendingTotal: pending.count ?? 0,
    pending: rows.slice(0, limit).map((r) => ({
      id: r.id,
      contact_id: r.contact_id,
      contact_name: r.contacts?.name ?? null,
      contact_company: r.contacts?.company ?? null,
      profile_url: r.profile_url,
      name: r.name,
      headline: r.headline,
      confidence: r.confidence,
      reason: r.reason,
    })),
  }
}
