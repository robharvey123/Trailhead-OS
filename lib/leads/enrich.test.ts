import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/anthropic/client', () => ({ anthropic: {}, ANTHROPIC_MODELS: { HAIKU: 'haiku' } }))

import { enrichLead, fromPdlPerson, fromWebSearchJson, jsonFromText, mergeEnrichment, pdlPerson, type EnrichInput } from './enrich'

const input: EnrichInput = { email: 'jane@acme.co.uk', name: 'Jane Smith', company: 'Acme', domain: 'acme.co.uk', isFreeMail: false, role: null }

function fakeFetch(routes: Record<string, { status: number; body: unknown }>) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url)
    const key = Object.keys(routes).find((k) => u.includes(k))
    const r = key ? routes[key] : { status: 404, body: {} }
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
}

describe('PDL mapping', () => {
  it('maps a person record', () => {
    const e = fromPdlPerson(
      {
        full_name: 'Jane Smith',
        job_title: 'Operations Director',
        linkedin_url: 'linkedin.com/in/janesmith',
        job_company_name: 'Acme Plumbing',
        job_company_website: 'acme.co.uk',
        job_company_size: '11-50',
        job_company_industry: 'construction',
        job_company_linkedin_url: 'linkedin.com/company/acme-plumbing',
        location_country: 'united kingdom',
      },
      9
    )
    expect(e).toMatchObject({
      linkedin_url: 'https://www.linkedin.com/in/janesmith',
      company_website: 'https://acme.co.uk',
      company_linkedin_url: 'https://www.linkedin.com/company/acme-plumbing',
      confidence: 'high',
    })
  })

  it('treats 404 as no match and 402 as out of credits', async () => {
    expect((await pdlPerson(input, 'k', fakeFetch({ 'person/enrich': { status: 404, body: {} } }))).status).toBe('no_match')
    const out = await pdlPerson(input, 'k', fakeFetch({ 'person/enrich': { status: 402, body: { error: 'quota' } } }))
    expect(out).toMatchObject({ status: 'failed', exhausted: true })
  })

  it('tops up company size from the company endpoint', async () => {
    const fetcher = fakeFetch({
      'person/enrich': { status: 200, body: { status: 200, likelihood: 7, data: { full_name: 'Jane Smith', linkedin_url: 'linkedin.com/in/js' } } },
      'company/enrich': { status: 200, body: { name: 'acme', display_name: 'Acme Plumbing', size: '11-50', industry: 'construction' } },
    })
    const out = await enrichLead(input, { pdlKey: 'k', webSearch: false, fetcher })
    expect(out.status).toBe('done')
    if (out.status === 'done') expect(out.data).toMatchObject({ company_name: 'Acme Plumbing', company_size: '11-50', confidence: 'medium' })
  })

  it('returns no match when nothing is configured', async () => {
    expect(await enrichLead(input, {})).toEqual({ status: 'no_match', provider: 'none' })
  })

  it('skips PDL once the monthly allowance is used', async () => {
    const fetcher = fakeFetch({})
    await enrichLead(input, { pdlKey: 'k', pdlAllowed: false, webSearch: false, fetcher })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('web search parsing', () => {
  it('reads fenced or bare JSON', () => {
    expect(jsonFromText('Here:\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(jsonFromText('blah {"a":2} blah')).toEqual({ a: 2 })
    expect(jsonFromText('no json')).toBeNull()
  })

  it('drops a URL that is not a LinkedIn profile', () => {
    const e = fromWebSearchJson({ linkedin_url: 'https://example.com/in/jane', job_title: 'Director', confidence: 'high' })
    expect(e.linkedin_url).toBeNull()
    expect(e.job_title).toBe('Director')
  })

  it('never overwrites when merging', () => {
    const a = fromWebSearchJson({ job_title: 'Owner' })
    expect(mergeEnrichment(a, { job_title: 'Other', company_size: '1-10' })).toMatchObject({ job_title: 'Owner', company_size: '1-10' })
  })
})
