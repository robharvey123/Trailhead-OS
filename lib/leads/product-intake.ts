import type { ProductSlug } from './detect'

/**
 * Product enquiry intake (pure: no database, no network, unit tested).
 *
 * engineeros.uk, mvpcricket.app and mvpgolf.app post every form submission,
 * server to server, to POST /api/webhooks/product-enquiry:
 *
 *   Content-Type: application/json
 *   X-Trailhead-Product: engineer-os | mvp-cricket | mvp-golf
 *   X-Trailhead-Timestamp: <unix seconds>
 *   X-Trailhead-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
 *
 * keyed with that product's secret (PRODUCT_ENQUIRY_SECRET_ENGINEER_OS,
 * _MVP_CRICKET, _MVP_GOLF). Same signing scheme as the Engineer OS lead
 * webhook, so verifyLeadSignature() checks it.
 */

export const INTAKE_PRODUCTS: readonly ProductSlug[] = ['engineer-os', 'mvp-cricket', 'mvp-golf']

export const ENQUIRY_KINDS = ['contact', 'demo_request', 'callback', 'early_access', 'pricing', 'partnership', 'support', 'other'] as const
export type EnquiryKind = (typeof ENQUIRY_KINDS)[number]

export const ENQUIRY_KIND_LABEL: Record<EnquiryKind, string> = {
  contact: 'Contact form',
  demo_request: 'Demo request',
  callback: 'Callback request',
  early_access: 'Early access',
  pricing: 'Pricing question',
  partnership: 'Partnership',
  support: 'Support',
  other: 'Enquiry',
}

export type FieldValue = string | number | boolean | null | string[]

export type ProductEnquiryPayload = {
  event: 'enquiry.created'
  version: 1
  product: ProductSlug
  id: string
  occurred_at: string
  kind: EnquiryKind
  contact: {
    name: string | null
    email: string
    phone: string | null
    organisation: string | null
    role: string | null
  }
  message: string | null
  fields: Record<string, FieldValue>
  page_url: string | null
  consent_text: string | null
  attribution: Record<string, string | null>
}

/** The env var that holds a product's signing secret. Engineer OS may reuse its lead webhook secret. */
export function secretEnvFor(product: ProductSlug): string[] {
  const key = `PRODUCT_ENQUIRY_SECRET_${product.toUpperCase().replace(/-/g, '_')}`
  return product === 'engineer-os' ? [key, 'ENGINEER_OS_LEAD_WEBHOOK_SECRET'] : [key]
}

export function isIntakeProduct(v: unknown): v is ProductSlug {
  return typeof v === 'string' && (INTAKE_PRODUCTS as readonly string[]).includes(v)
}

const ID_RE = /^[A-Za-z0-9:_\-.]{1,120}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/
const MAX_FIELDS = 30

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/\u0000/g, '').trim()
  return t ? t.slice(0, max) : null
}

/**
 * UK-friendly phone tidy: keeps +, digits and spaces, turns 07... into +447...
 * Anything that is not 7 to 15 digits is dropped rather than refused, so a
 * typo in the phone box never loses the enquiry.
 */
export function normalisePhone(raw: unknown): string | null {
  const s = str(raw, 40)
  if (!s) return null
  let digits = s.replace(/[^\d+]/g, '')
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`
  if (/^0\d{9,10}$/.test(digits)) digits = `+44${digits.slice(1)}`
  if (/^44\d{9,10}$/.test(digits)) digits = `+${digits}`
  const count = digits.replace(/\D/g, '').length
  if (count < 7 || count > 15) return null
  return digits
}

function cleanFields(raw: unknown): Record<string, FieldValue> | { error: string } {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'fields must be an object' }
  const out: Record<string, FieldValue> = {}
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_FIELDS) return { error: `fields can hold at most ${MAX_FIELDS} keys` }
  for (const [k, v] of entries) {
    if (!FIELD_KEY_RE.test(k)) return { error: `fields.${k}: keys are snake_case, up to 40 characters` }
    if (v == null) out[k] = null
    else if (typeof v === 'string') out[k] = v.trim().slice(0, 1000)
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'boolean') out[k] = v
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = (v as string[]).slice(0, 20).map((x) => x.trim().slice(0, 200))
    else return { error: `fields.${k} must be a string, number, boolean, null or list of strings` }
  }
  return out
}

/** Shape check before anything touches the database. */
export function validateProductEnquiry(raw: unknown, headerProduct: ProductSlug): { payload: ProductEnquiryPayload } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'body must be a JSON object' }
  const p = raw as Record<string, unknown>
  if (p.event !== 'enquiry.created') return { error: 'unsupported event' }
  if (p.version !== 1) return { error: 'unsupported version' }
  if (p.product !== headerProduct) return { error: 'product does not match X-Trailhead-Product' }
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) return { error: 'id must be 1 to 120 characters of letters, digits, : _ - .' }
  if (typeof p.occurred_at !== 'string' || Number.isNaN(Date.parse(p.occurred_at))) return { error: 'invalid occurred_at' }
  const kind = (p.kind ?? 'contact') as EnquiryKind
  if (!ENQUIRY_KINDS.includes(kind)) return { error: `kind must be one of ${ENQUIRY_KINDS.join(', ')}` }

  const c = p.contact as Record<string, unknown> | undefined
  if (!c || typeof c !== 'object') return { error: 'contact is required' }
  const email = str(c.email, 254)?.toLowerCase() ?? null
  if (!email || !EMAIL_RE.test(email)) return { error: 'contact.email is required and must be valid' }

  const fields = cleanFields(p.fields)
  if ('error' in fields && typeof fields.error === 'string') return { error: fields.error }

  const attribution: Record<string, string | null> = {}
  if (p.attribution && typeof p.attribution === 'object' && !Array.isArray(p.attribution)) {
    for (const [k, v] of Object.entries(p.attribution as Record<string, unknown>).slice(0, 15)) {
      if (FIELD_KEY_RE.test(k)) attribution[k] = str(v, 300)
    }
  }

  const pageUrl = str(p.page_url, 500)
  return {
    payload: {
      event: 'enquiry.created',
      version: 1,
      product: headerProduct,
      id: p.id,
      occurred_at: new Date(p.occurred_at).toISOString(),
      kind,
      contact: {
        name: str(c.name, 120),
        email,
        phone: normalisePhone(c.phone),
        organisation: str(c.organisation, 160),
        role: str(c.role, 120),
      },
      message: str(p.message, 5000),
      fields: fields as Record<string, FieldValue>,
      page_url: pageUrl && /^https?:\/\//i.test(pageUrl) ? pageUrl : null,
      consent_text: str(p.consent_text, 1000),
      attribution,
    },
  }
}

/** "club_name" -> "Club name". */
export function fieldLabel(key: string): string {
  const s = key.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function fieldText(v: FieldValue): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return String(v)
}

/** One-line summary for the lead card and notifications: the message, else the form answers. */
export function enquirySummary(p: Pick<ProductEnquiryPayload, 'message' | 'fields'>): string | null {
  if (p.message) return p.message
  const lines = Object.entries(p.fields)
    .filter(([, v]) => fieldText(v))
    .map(([k, v]) => `${fieldLabel(k)}: ${fieldText(v)}`)
  return lines.length ? lines.join('\n') : null
}

/**
 * Every product a lead has asked about, in the order they asked, then the
 * lead's own product. One person can enquire about several products; the
 * lead row keeps one product_slug (the latest), so filters use this list.
 */
export function leadProducts(lead: { product_slug: string | null }, history: ReadonlyArray<{ product_slug: string }> | undefined): string[] {
  const out: string[] = []
  for (const h of history ?? []) if (!out.includes(h.product_slug)) out.push(h.product_slug)
  if (lead.product_slug && !out.includes(lead.product_slug)) out.push(lead.product_slug)
  return out
}
