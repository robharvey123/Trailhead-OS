import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'
import { normaliseLinkedInUrl } from './detect'

/**
 * Lead enrichment. No LinkedIn scraping anywhere: LinkedIn has no public
 * person lookup API and its terms forbid automated collection.
 *
 *   1. People Data Labs (PDL_API_KEY). A licensed data provider. The free
 *      plan gives 100 person and 100 company lookups a month and returns
 *      job title, company and the LinkedIn URL. A lookup with no match is
 *      not charged.
 *   2. Claude web search (ANTHROPIC_API_KEY, on unless LEADS_WEB_SEARCH=off).
 *      Searches the public web for the person's LinkedIn profile URL and
 *      role, the same as typing their name into Google. About 2 to 5p a lead.
 *   3. Nothing configured: the review card still offers a LinkedIn people
 *      search link the user opens themselves.
 *
 * Only name, email, company and domain leave the OS. The message itself is
 * never sent to a provider.
 */

export type EnrichInput = {
  email: string
  name: string | null
  company: string | null
  domain: string | null
  isFreeMail: boolean
  role: string | null
}

export type Enrichment = {
  name: string | null
  job_title: string | null
  linkedin_url: string | null
  company_name: string | null
  company_website: string | null
  company_size: string | null
  company_industry: string | null
  company_linkedin_url: string | null
  location: string | null
  confidence: 'high' | 'medium' | 'low' | null
}

export type EnrichOutcome =
  | { status: 'done'; provider: string; data: Enrichment; raw: unknown }
  | { status: 'no_match'; provider: string; raw?: unknown }
  | { status: 'failed'; provider: string; error: string; exhausted?: boolean }

type FetchLike = typeof fetch

const EMPTY: Enrichment = {
  name: null,
  job_title: null,
  linkedin_url: null,
  company_name: null,
  company_website: null,
  company_size: null,
  company_industry: null,
  company_linkedin_url: null,
  location: null,
  confidence: null,
}

const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

function website(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  const host = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0]
  return host.includes('.') ? `https://${host.toLowerCase()}` : null
}

/** Map a PDL person record to our shape. */
export function fromPdlPerson(data: Record<string, unknown>, likelihood: number | null): Enrichment {
  const location = str(data.location_name) ?? str(data.location_locality) ?? str(data.location_country)
  return {
    name: str(data.full_name),
    job_title: str(data.job_title),
    linkedin_url: normaliseLinkedInUrl(str(data.linkedin_url)),
    company_name: str(data.job_company_name),
    company_website: website(data.job_company_website),
    company_size: str(data.job_company_size),
    company_industry: str(data.job_company_industry),
    company_linkedin_url: normaliseLinkedInUrl(str(data.job_company_linkedin_url), 'company'),
    location,
    confidence: likelihood == null ? 'medium' : likelihood >= 8 ? 'high' : likelihood >= 6 ? 'medium' : 'low',
  }
}

/** Map a PDL company record to the company half of our shape. */
export function fromPdlCompany(data: Record<string, unknown>): Partial<Enrichment> {
  const loc = data.location as Record<string, unknown> | null | undefined
  return {
    company_name: str(data.display_name) ?? str(data.name),
    company_website: website(data.website),
    company_size: str(data.size) ?? (typeof data.employee_count === 'number' ? String(data.employee_count) : null),
    company_industry: str(data.industry),
    company_linkedin_url: normaliseLinkedInUrl(str(data.linkedin_url), 'company'),
    location: str(loc?.name),
  }
}

/** Fill blanks in `base` from `extra`; never overwrite what is there. */
export function mergeEnrichment(base: Enrichment, extra: Partial<Enrichment>): Enrichment {
  const out = { ...base }
  for (const [k, v] of Object.entries(extra) as Array<[keyof Enrichment, Enrichment[keyof Enrichment]]>) {
    if (out[k] == null && v != null) (out as Record<string, unknown>)[k] = v
  }
  return out
}

const PDL = 'https://api.peopledatalabs.com/v5'

export async function pdlPerson(input: EnrichInput, apiKey: string, fetcher: FetchLike = fetch): Promise<EnrichOutcome> {
  const params = new URLSearchParams({ email: input.email, min_likelihood: '5', titlecase: 'true' })
  if (input.name) params.set('name', input.name)
  if (input.company) params.set('company', input.company)
  else if (input.domain && !input.isFreeMail) params.set('company', input.domain)
  try {
    const res = await fetcher(`${PDL}/person/enrich?${params}`, { headers: { 'X-Api-Key': apiKey, Accept: 'application/json' } })
    if (res.status === 404) return { status: 'no_match', provider: 'pdl' }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.status === 402 || res.status === 429) {
      return { status: 'failed', provider: 'pdl', error: `PDL ${res.status}: credits or rate limit`, exhausted: true }
    }
    if (!res.ok) return { status: 'failed', provider: 'pdl', error: `PDL ${res.status}: ${JSON.stringify(body.error ?? body).slice(0, 200)}` }
    const data = (body.data ?? {}) as Record<string, unknown>
    const likelihood = typeof body.likelihood === 'number' ? body.likelihood : null
    return { status: 'done', provider: 'pdl', data: fromPdlPerson(data, likelihood), raw: { likelihood, data } }
  } catch (err) {
    return { status: 'failed', provider: 'pdl', error: err instanceof Error ? err.message : 'PDL request failed' }
  }
}

export async function pdlCompany(domain: string, apiKey: string, fetcher: FetchLike = fetch): Promise<Partial<Enrichment> | null> {
  try {
    const params = new URLSearchParams({ website: domain, titlecase: 'true' })
    const res = await fetcher(`${PDL}/company/enrich?${params}`, { headers: { 'X-Api-Key': apiKey, Accept: 'application/json' } })
    if (!res.ok) return null
    return fromPdlCompany((await res.json()) as Record<string, unknown>)
  } catch {
    return null
  }
}

/** Pull the JSON object out of a model reply. */
export function jsonFromText(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  try {
    const v = JSON.parse(candidate) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function fromWebSearchJson(j: Record<string, unknown>): Enrichment {
  const conf = j.confidence === 'high' || j.confidence === 'medium' || j.confidence === 'low' ? j.confidence : 'low'
  return {
    name: str(j.name),
    job_title: str(j.job_title),
    linkedin_url: normaliseLinkedInUrl(str(j.linkedin_url)),
    company_name: str(j.company_name),
    company_website: website(j.company_website),
    company_size: str(j.company_size),
    company_industry: str(j.company_industry),
    company_linkedin_url: normaliseLinkedInUrl(str(j.company_linkedin_url), 'company'),
    location: str(j.location),
    confidence: conf,
  }
}

const WEB_SYSTEM = `You find public business information about a person who has contacted a UK company, so it can be added to the CRM.
Use web search. Good queries: "<name>" "<company>" linkedin, "<name>" <email domain>, the company's own website.
Rules:
- Only report a LinkedIn profile URL that appeared in your search results and clearly belongs to this person (name matches AND company, domain, role or location fits). If unsure, leave it null. Never guess or construct a URL.
- Do not visit or fetch linkedin.com pages; search results are enough.
- company_size is a headcount band like "1-10" or "11-50" if you find one.
- confidence: high = name and company both confirmed on the profile; medium = strong but partial; low = weak.
Reply with one JSON object only:
{"name":null,"job_title":null,"linkedin_url":null,"company_name":null,"company_website":null,"company_size":null,"company_industry":null,"company_linkedin_url":null,"location":null,"confidence":"low","evidence":"one short sentence"}`

export async function webSearchEnrich(input: EnrichInput): Promise<EnrichOutcome> {
  if (!process.env.ANTHROPIC_API_KEY) return { status: 'failed', provider: 'web', error: 'ANTHROPIC_API_KEY is not set' }
  const facts = [
    input.name ? `Name: ${input.name}` : null,
    `Email domain: ${input.domain ?? 'unknown'}${input.isFreeMail ? ' (personal email provider, says nothing about the employer)' : ''}`,
    input.company ? `Company or organisation they gave: ${input.company}` : null,
    input.role ? `Role they gave: ${input.role}` : null,
    'Country: probably United Kingdom',
  ].filter(Boolean)
  try {
    const res = await anthropic.messages.create({
      model: ANTHROPIC_MODELS.HAIKU,
      max_tokens: 1500,
      system: WEB_SYSTEM,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', country: 'GB' } }],
      messages: [{ role: 'user', content: facts.join('\n') }],
    })
    const text = res.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    const j = jsonFromText(text)
    if (!j) return { status: 'failed', provider: 'web', error: 'Could not read the search answer' }
    const data = fromWebSearchJson(j)
    const raw = { evidence: str(j.evidence, 400), usage: res.usage }
    const found = data.linkedin_url || data.job_title || data.company_name
    return found ? { status: 'done', provider: 'web', data, raw } : { status: 'no_match', provider: 'web', raw }
  } catch (err) {
    return { status: 'failed', provider: 'web', error: err instanceof Error ? err.message.slice(0, 300) : 'Web search failed' }
  }
}

export type EnrichOptions = {
  pdlKey?: string | null
  /** False once this month's PDL allowance is used. */
  pdlAllowed?: boolean
  webSearch?: boolean
  fetcher?: FetchLike
}

/** PDL first, then web search when PDL finds nothing or has no LinkedIn URL. */
export async function enrichLead(input: EnrichInput, opts: EnrichOptions): Promise<EnrichOutcome> {
  let result: EnrichOutcome | null = null
  let pdlExhausted = false
  if (opts.pdlKey && opts.pdlAllowed !== false) {
    result = await pdlPerson(input, opts.pdlKey, opts.fetcher)
    if (result.status === 'failed' && result.exhausted) pdlExhausted = true
    if (result.status === 'done' && !result.data.company_size && input.domain && !input.isFreeMail) {
      const company = await pdlCompany(input.domain, opts.pdlKey, opts.fetcher)
      if (company) result = { ...result, data: mergeEnrichment(result.data, company) }
    }
    if (result.status === 'done' && result.data.linkedin_url) return result
  }

  if (opts.webSearch && (input.name || input.company)) {
    const web = await webSearchEnrich(input)
    if (result?.status === 'done' && web.status === 'done') {
      return { status: 'done', provider: 'pdl+web', data: mergeEnrichment(result.data, web.data), raw: { pdl: result.raw, web: web.raw } }
    }
    if (web.status === 'done') return web
    if (result?.status === 'done') return result
    if (web.status === 'no_match' || result?.status === 'no_match') return { status: 'no_match', provider: result ? `${result.provider}+web` : 'web' }
    return pdlExhausted ? { ...web, exhausted: true } : web
  }
  return result ?? { status: 'no_match', provider: 'none' }
}

export { EMPTY as EMPTY_ENRICHMENT }
