/**
 * Match CRM contacts to people in Rob's LinkedIn network (1st-degree
 * connections, read by the Chrome extension or from LinkedIn's
 * Connections.csv export). Pure functions; the service in
 * lib/crm/linkedin-connections.ts stores and applies the results.
 *
 *   exact   same email address (only the CSV export carries emails)
 *   high    same first and last name, and the contact's company shows in the
 *           connection's company, job title or headline
 *   medium  same name, the only one in the network, nothing to check it against
 *   low     same name but a different company (they may have moved on)
 *
 * exact and high are applied straight away; medium and low wait for a yes.
 */

export type MatchConfidence = 'exact' | 'high' | 'medium' | 'low'

export interface NetworkPerson {
  profile_url: string
  full_name: string | null
  first_name?: string | null
  last_name?: string | null
  headline?: string | null
  company?: string | null
  position?: string | null
  email?: string | null
}

export interface MatchContact {
  id: string
  name: string | null
  email: string | null
  company: string | null
  /** The linked account's name, when the contact has one. */
  account_name?: string | null
}

export interface ContactMatch {
  contact_id: string
  profile_url: string
  name: string | null
  headline: string | null
  confidence: MatchConfidence
  reason: string
}

export const AUTO_APPLY: ReadonlySet<MatchConfidence> = new Set(['exact', 'high'])

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sir', 'dame', 'rev', 'cllr'])

/** Plain lowercase letters and spaces; accents, emoji, credentials after a comma and brackets dropped. */
export function plainText(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** "first last" from a display name, or null when there are not two parts. */
export function nameKey(name: string | null | undefined): string | null {
  if (!name) return null
  const cut = name.split(',')[0].replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  const parts = plainText(cut)
    .split(' ')
    .filter((p) => p && !TITLES.has(p) && !/^\d+$/.test(p))
  // Trailing credentials in capitals ("Jane Smith MBA") were lowered: drop the
  // usual ones so the surname is the last real word.
  while (parts.length > 2 && CREDENTIALS.has(parts[parts.length - 1])) parts.pop()
  if (parts.length < 2) return null
  return `${parts[0]} ${parts[parts.length - 1]}`
}

const CREDENTIALS = new Set(['mba', 'cfa', 'aca', 'acca', 'fca', 'cima', 'phd', 'msc', 'bsc', 'ba', 'ma', 'mcips', 'frsa', 'cmgr', 'mcmi', 'fcmi', 'obe', 'mbe', 'cbe', 'pmp', 'ceng', 'jr', 'sr', 'ii', 'iii'])

const COMPANY_NOISE = new Set([
  'ltd', 'limited', 'plc', 'llc', 'llp', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'group', 'holdings',
  'the', 'and', 'uk', 'gb', 'international', 'intl', 'srl', 'spa', 'gmbh', 'ag', 'bv', 'sa', 'ab', 'as', 'oy', 'services', 'solutions',
])

/** Significant words of a company name. "The Acme Group Ltd" -> ["acme"]. */
export function companyWords(company: string | null | undefined): string[] {
  const words = plainText(company).split(' ').filter(Boolean)
  const kept = words.filter((w) => !COMPANY_NOISE.has(w))
  if (kept.length === 0) return []
  // Short names ("BP", "EY") only count when they are the whole name.
  return kept.length === 1 ? kept : kept.filter((w) => w.length >= 3)
}

/** Does the person's company, job title or headline mention the contact's company? */
export function companyFits(companies: Array<string | null | undefined>, person: NetworkPerson): boolean {
  const haystack = ` ${plainText([person.company, person.position, person.headline].filter(Boolean).join(' '))} `
  if (haystack.trim() === '') return false
  for (const c of companies) {
    const words = companyWords(c)
    if (words.length === 0) continue
    const phrase = words.join(' ')
    if (haystack.includes(` ${phrase} `)) return true
    // Every significant word present, in any order ("Wide Advocacy" vs "Advocacy, Wide").
    if (words.length > 1 && words.every((w) => haystack.includes(` ${w} `))) return true
  }
  return false
}

function hasCompany(person: NetworkPerson): boolean {
  return !!(person.company || person.position || person.headline)
}

/**
 * Best LinkedIn matches for contacts that have no LinkedIn URL yet. Returns at
 * most one exact/high match per contact, otherwise up to three candidates.
 */
export function matchContacts(contacts: MatchContact[], people: NetworkPerson[], opts: { taken?: Set<string> } = {}): ContactMatch[] {
  const taken = opts.taken ?? new Set<string>()
  const byEmail = new Map<string, NetworkPerson>()
  const byName = new Map<string, NetworkPerson[]>()
  for (const p of people) {
    if (!p.profile_url || taken.has(p.profile_url)) continue
    const email = p.email?.trim().toLowerCase()
    if (email) byEmail.set(email, p)
    const key = nameKey(p.full_name ?? [p.first_name, p.last_name].filter(Boolean).join(' '))
    if (key) byName.set(key, [...(byName.get(key) ?? []), p])
  }

  const out: ContactMatch[] = []
  const claimed = new Set<string>()
  const row = (c: MatchContact, p: NetworkPerson, confidence: MatchConfidence, reason: string): ContactMatch => ({
    contact_id: c.id,
    profile_url: p.profile_url,
    name: p.full_name ?? ([p.first_name, p.last_name].filter(Boolean).join(' ') || null),
    headline: p.headline ?? ([p.position, p.company].filter(Boolean).join(' at ') || null),
    confidence,
    reason,
  })

  // Sure matches first, so a profile is never given to two contacts.
  const pending: Array<{ c: MatchContact; candidates: NetworkPerson[] }> = []
  for (const c of contacts) {
    const email = c.email?.trim().toLowerCase()
    const viaEmail = email ? byEmail.get(email) : undefined
    if (viaEmail && !claimed.has(viaEmail.profile_url)) {
      claimed.add(viaEmail.profile_url)
      out.push(row(c, viaEmail, 'exact', 'Same email address'))
      continue
    }
    const key = nameKey(c.name)
    const candidates = key ? (byName.get(key) ?? []) : []
    if (candidates.length === 0) continue
    const companies = [c.company, c.account_name]
    const fits = candidates.filter((p) => companyFits(companies, p))
    if (fits.length === 1 && !claimed.has(fits[0].profile_url)) {
      claimed.add(fits[0].profile_url)
      out.push(row(c, fits[0], 'high', 'Same name and company'))
      continue
    }
    pending.push({ c, candidates })
  }

  for (const { c, candidates } of pending) {
    const free = candidates.filter((p) => !claimed.has(p.profile_url))
    const contactHasCompany = companyWords(c.company).length > 0 || companyWords(c.account_name).length > 0
    for (const p of free.slice(0, 3)) {
      if (free.length === 1 && (!contactHasCompany || !hasCompany(p))) {
        out.push(row(c, p, 'medium', 'Same name, the only one in your connections'))
      } else if (free.length > 1) {
        out.push(row(c, p, 'low', `Same name, one of ${free.length} in your connections`))
      } else {
        out.push(row(c, p, 'low', 'Same name, different company (they may have moved)'))
      }
    }
  }
  return out
}

/** People found anywhere in a LinkedIn connections response (normalised or not). */
export interface ParsedConnection {
  member_id: string | null
  public_id: string
  first_name: string | null
  last_name: string | null
  headline: string | null
  connected_at: string | null
}

const MEMBER_RE = /fsd_profile:([^,)\s]+)/

export function parseConnectionsPage(body: unknown, selfMemberId?: string | null): ParsedConnection[] {
  const profiles = new Map<string, ParsedConnection>()
  const createdByMember = new Map<string, number>()
  const seen = new Set<unknown>()

  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 12 || seen.has(v)) return
    seen.add(v)
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1)
      return
    }
    const o = v as Record<string, unknown>
    if (typeof o.publicIdentifier === 'string' && o.publicIdentifier && (typeof o.firstName === 'string' || typeof o.lastName === 'string')) {
      const urn = typeof o.entityUrn === 'string' ? o.entityUrn : ''
      const member = MEMBER_RE.exec(urn)?.[1] ?? null
      profiles.set(o.publicIdentifier, {
        member_id: member,
        public_id: o.publicIdentifier,
        first_name: typeof o.firstName === 'string' ? o.firstName : null,
        last_name: typeof o.lastName === 'string' ? o.lastName : null,
        headline: typeof o.headline === 'string' ? o.headline : null,
        connected_at: null,
      })
    }
    if (typeof o.createdAt === 'number') {
      const ref = [o.connectedMember, o['*connectedMemberResolutionResult'], o.connectedMemberResolutionResult]
        .map((r) => (typeof r === 'string' ? r : r && typeof r === 'object' ? (r as Record<string, unknown>).entityUrn : null))
        .find((r): r is string => typeof r === 'string')
      const member = ref ? MEMBER_RE.exec(ref)?.[1] : null
      if (member) createdByMember.set(member, o.createdAt)
    }
    for (const x of Object.values(o)) walk(x, depth + 1)
  }
  walk(body, 0)

  const out: ParsedConnection[] = []
  for (const p of profiles.values()) {
    if (selfMemberId && p.member_id === selfMemberId) continue
    const created = p.member_id ? createdByMember.get(p.member_id) : undefined
    out.push({ ...p, connected_at: created ? new Date(created).toISOString() : null })
  }
  return out
}

/** Rows of LinkedIn's Connections.csv export (Settings > Data privacy > Get a copy of your data). */
export interface CsvConnection {
  first_name: string | null
  last_name: string | null
  profile_url: string
  email: string | null
  company: string | null
  position: string | null
  connected_at: string | null
}

/** The export starts with a few lines of notes before the header row. */
export function connectionsCsvBody(text: string): string | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const at = lines.findIndex((l) => /first name/i.test(l) && /url/i.test(l))
  return at === -1 ? null : lines.slice(at).join('\n')
}

export function connectedOn(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null
  const t = Date.parse(`${raw.trim()} 12:00 UTC`)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}
