import type { Party } from '../types'

/**
 * The profile key of a LinkedIn URL, as the SQL linkedin_key() computes it:
 * the part after /in/, lower case. 'https://www.linkedin.com/in/Jane-Smith/'
 * gives 'jane-smith'. Null when there is no /in/ part.
 */
export function linkedinKey(url: string | null | undefined): string | null {
  const m = /\/in\/([^/?#]+)/.exec(url ?? '')
  if (!m) return null
  let slug = m[1]
  try {
    slug = decodeURIComponent(slug)
  } catch {
    // keep it as written
  }
  return slug.toLowerCase() || null
}

/** Every key a contact's LinkedIn URL could carry for this person: vanity name and member id. */
export function partyLinkedinKeys(p: Pick<Party, 'handle' | 'providerId' | 'profileUrl'>): string[] {
  const keys = [p.handle?.toLowerCase() ?? null, linkedinKey(p.profileUrl), p.providerId ? p.providerId.toLowerCase() : null]
  return [...new Set(keys.filter((k): k is string => !!k))]
}

/** A tidy public profile URL for a person: vanity form when known, else the member id form. */
export function profileUrlFor(p: Pick<Party, 'handle' | 'providerId' | 'profileUrl'>): string | null {
  if (p.handle) return `https://www.linkedin.com/in/${p.handle}`
  if (p.profileUrl && /\/in\//.test(p.profileUrl)) return p.profileUrl.split('?')[0]
  return p.providerId ? `https://www.linkedin.com/in/${p.providerId}` : null
}
