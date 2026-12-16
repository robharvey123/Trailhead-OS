import { describe, expect, it } from 'vitest'
import { computeSignature, verifyLeadSignature } from './engineer-os-webhook'
import { enquirySummary, fieldLabel, isIntakeProduct, leadProducts, normalisePhone, secretEnvFor, validateProductEnquiry } from './product-intake'

const base = {
  event: 'enquiry.created',
  version: 1,
  product: 'mvp-cricket',
  id: 'contact:7d9f2c1e-0000-4000-8000-000000000001',
  occurred_at: '2026-12-15T21:00:00Z',
  kind: 'demo_request',
  contact: { name: ' Sam Jones ', email: 'Sam@ExampleCC.co.uk ', phone: '07700 900123', organisation: 'Example CC', role: 'Club secretary' },
  message: 'Can we see it before nets start?',
  fields: { club_name: 'Example CC', teams: 4, play_cricket_site_id: '1234', interests: ['availability', 'match fees'], newsletter: true },
  page_url: 'https://mvpcricket.app/early-access',
  attribution: { utm_source: 'linkedin', 'Bad Key': 'x' },
}

describe('validateProductEnquiry', () => {
  it('accepts a full payload and tidies it', () => {
    const r = validateProductEnquiry(base, 'mvp-cricket')
    if ('error' in r) throw new Error(r.error)
    expect(r.payload.contact.email).toBe('sam@examplecc.co.uk')
    expect(r.payload.contact.name).toBe('Sam Jones')
    expect(r.payload.contact.phone).toBe('+447700900123')
    expect(r.payload.fields.teams).toBe(4)
    expect(r.payload.attribution).toEqual({ utm_source: 'linkedin' })
    expect(r.payload.occurred_at).toBe('2026-12-15T21:00:00.000Z')
  })

  it('defaults kind to contact and allows no phone or message', () => {
    const r = validateProductEnquiry({ ...base, kind: undefined, message: null, contact: { email: 'a@b.co' }, fields: undefined }, 'mvp-cricket')
    if ('error' in r) throw new Error(r.error)
    expect(r.payload.kind).toBe('contact')
    expect(r.payload.contact.phone).toBeNull()
    expect(r.payload.fields).toEqual({})
  })

  it('refuses a body whose product does not match the header (stops one site posting as another)', () => {
    expect(validateProductEnquiry(base, 'mvp-golf')).toEqual({ error: 'product does not match X-Trailhead-Product' })
  })

  it('needs an email, a stable id and a known kind', () => {
    expect(validateProductEnquiry({ ...base, contact: { name: 'x' } }, 'mvp-cricket')).toHaveProperty('error')
    expect(validateProductEnquiry({ ...base, id: 'has spaces' }, 'mvp-cricket')).toHaveProperty('error')
    expect(validateProductEnquiry({ ...base, kind: 'sales' }, 'mvp-cricket')).toHaveProperty('error')
    expect(validateProductEnquiry({ ...base, version: 2 }, 'mvp-cricket')).toHaveProperty('error')
  })

  it('refuses nested objects and odd keys in fields', () => {
    expect(validateProductEnquiry({ ...base, fields: { club: { name: 'x' } } }, 'mvp-cricket')).toHaveProperty('error')
    expect(validateProductEnquiry({ ...base, fields: { 'Club Name': 'x' } }, 'mvp-cricket')).toHaveProperty('error')
  })

  it('drops a page_url that is not http(s)', () => {
    const r = validateProductEnquiry({ ...base, page_url: 'javascript:alert(1)' }, 'mvp-cricket')
    if ('error' in r) throw new Error(r.error)
    expect(r.payload.page_url).toBeNull()
  })
})

describe('helpers', () => {
  it('normalises UK numbers and drops junk', () => {
    expect(normalisePhone('01277 123456')).toBe('+441277123456')
    expect(normalisePhone('+44 7700 900123')).toBe('+447700900123')
    expect(normalisePhone('0044 7700 900123')).toBe('+447700900123')
    expect(normalisePhone('call me')).toBeNull()
  })

  it('knows the three products and their secrets', () => {
    expect(isIntakeProduct('mvp-golf')).toBe(true)
    expect(isIntakeProduct('trailhead')).toBe(false)
    expect(secretEnvFor('mvp-golf')).toEqual(['PRODUCT_ENQUIRY_SECRET_MVP_GOLF'])
    expect(secretEnvFor('engineer-os')).toEqual(['PRODUCT_ENQUIRY_SECRET_ENGINEER_OS', 'ENGINEER_OS_LEAD_WEBHOOK_SECRET'])
  })

  it('summarises from the message, else the form answers', () => {
    expect(enquirySummary({ message: 'Hi', fields: { a: 1 } })).toBe('Hi')
    expect(enquirySummary({ message: null, fields: { society_name: 'Brentwood Golfers', members: 40, empty: '' } })).toBe('Society name: Brentwood Golfers\nMembers: 40')
    expect(fieldLabel('play_cricket_site_id')).toBe('Play cricket site id')
  })

  it('signs the same way the Engineer OS webhook does', () => {
    const body = JSON.stringify(base)
    const sig = computeSignature(body, 'secret', 1_800_000_000)
    expect(verifyLeadSignature({ body, secret: 'secret', timestamp: '1800000000', signature: sig, nowSeconds: 1_800_000_010 })).toEqual({ ok: true })
    expect(verifyLeadSignature({ body: body + ' ', secret: 'secret', timestamp: '1800000000', signature: sig, nowSeconds: 1_800_000_010 })).toEqual({ ok: false, reason: 'bad_signature' })
  })
})

describe('leadProducts', () => {
  it('keeps every product one person asked about, in order, once each', () => {
    const history = [{ product_slug: 'mvp-cricket' }, { product_slug: 'mvp-golf' }, { product_slug: 'mvp-cricket' }, { product_slug: 'engineer-os' }]
    expect(leadProducts({ product_slug: 'engineer-os' }, history)).toEqual(['mvp-cricket', 'mvp-golf', 'engineer-os'])
  })

  it('falls back to the lead product, or nothing for a Trailhead lead', () => {
    expect(leadProducts({ product_slug: 'mvp-golf' }, undefined)).toEqual(['mvp-golf'])
    expect(leadProducts({ product_slug: null }, [])).toEqual([])
  })
})
