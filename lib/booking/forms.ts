// Parsing the Settings > Booking forms. Pure, so the rules are tested.

import type { BookingLocation, BookingQuestion } from './types'

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/
/** Taken by the app's own routes under /book. */
export const RESERVED_SLUGS = new Set(['manage', 'new', 'admin', 'api'])

const LOCATIONS: BookingLocation[] = ['google_meet', 'trailhead_call', 'phone', 'in_person']

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}

/** One question per line. A trailing * makes it required. */
export function parseQuestions(text: string): BookingQuestion[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((l) => {
      const required = l.endsWith('*')
      return { label: l.replace(/\s*\*$/, '').trim().slice(0, 200), required }
    })
    .filter((q) => q.label)
}

export function questionsToText(questions: BookingQuestion[]): string {
  return questions.map((q) => (q.required ? `${q.label} *` : q.label)).join('\n')
}

export type FieldGet = (key: string) => string | null

export interface PageInput {
  slug: string
  display_name: string | null
  headline: string | null
  active: boolean
}

export function parsePageForm(get: FieldGet): { error: string } | { value: PageInput } {
  const slug = (get('slug') ?? '').trim().toLowerCase()
  if (!SLUG_RE.test(slug)) return { error: 'The link name needs 2 to 40 letters, numbers or dashes' }
  if (RESERVED_SLUGS.has(slug)) return { error: `“${slug}” is taken by the app. Pick another link name` }
  return {
    value: {
      slug,
      display_name: (get('display_name') ?? '').trim().slice(0, 120) || null,
      headline: (get('headline') ?? '').trim().slice(0, 300) || null,
      active: get('active') === 'on',
    },
  }
}

export interface TypeInput {
  name: string
  slug: string
  description: string | null
  minutes: number
  location: BookingLocation
  location_detail: string | null
  questions: BookingQuestion[]
  buffer_minutes: number
  notice_minutes: number
  horizon_days: number
  use_sales_block: boolean
  brand: string
  active: boolean
}

function int(v: string | null, fallback: number): number {
  const n = Number(v)
  return v !== null && v.trim() !== '' && Number.isFinite(n) ? Math.round(n) : fallback
}

/** brandKeys: the owner's brands; a call must belong to one of them. */
export function parseTypeForm(get: FieldGet, brandKeys: string[] = ['trailhead', 'engineer_os', 'mvp_cricket']): { error: string } | { value: TypeInput } {
  const name = (get('name') ?? '').trim().slice(0, 120)
  if (!name) return { error: 'Give the call a name' }
  const slug = ((get('slug') ?? '').trim().toLowerCase() || slugify(name))
  if (!SLUG_RE.test(slug)) return { error: 'The link name needs 2 to 40 letters, numbers or dashes' }
  const minutes = int(get('minutes'), 30)
  if (minutes < 10 || minutes > 240) return { error: 'A call runs 10 to 240 minutes' }
  const location = get('location') as BookingLocation
  if (!LOCATIONS.includes(location)) return { error: 'Pick where the call happens' }
  const detail = (get('location_detail') ?? '').trim().slice(0, 300) || null
  if (location === 'in_person' && !detail) return { error: 'Add the address for an in-person meeting' }
  const brand = get('brand') || brandKeys[0] || 'trailhead'
  if (!brandKeys.includes(brand)) return { error: 'Pick a brand' }
  const buffer = int(get('buffer_minutes'), 10)
  const noticeHours = int(get('notice_hours'), 4)
  const horizon = int(get('horizon_days'), 21)
  if (buffer < 0 || buffer > 120) return { error: 'The gap around meetings is 0 to 120 minutes' }
  if (noticeHours < 0 || noticeHours > 336) return { error: 'Notice is 0 to 336 hours (two weeks)' }
  if (horizon < 1 || horizon > 120) return { error: 'Booking ahead is 1 to 120 days' }
  return {
    value: {
      name,
      slug,
      description: (get('description') ?? '').trim().slice(0, 1000) || null,
      minutes,
      location,
      location_detail: location === 'in_person' ? detail : null,
      questions: parseQuestions(get('questions') ?? ''),
      buffer_minutes: buffer,
      notice_minutes: noticeHours * 60,
      horizon_days: horizon,
      use_sales_block: get('use_sales_block') === 'on',
      brand,
      active: get('active') === 'on',
    },
  }
}

export interface BrandInput {
  name: string
  link: string
  site_url: string | null
}

/** A brand: its name, the ?for= link name, and the website it belongs to. */
export function parseBrandForm(get: FieldGet): { error: string } | { value: BrandInput } {
  const name = (get('name') ?? '').trim().slice(0, 80)
  if (!name) return { error: 'Give the brand a name' }
  const link = (get('link') ?? '').trim().toLowerCase() || slugify(name)
  if (!SLUG_RE.test(link)) return { error: 'The link name needs 2 to 40 letters, numbers or dashes' }
  let site = (get('site_url') ?? '').trim()
  if (site) {
    if (!/^https?:\/\//i.test(site)) site = `https://${site}`
    try {
      const u = new URL(site)
      if (!u.hostname.includes('.')) return { error: 'That website address doesn’t look right' }
      site = u.origin
    } catch {
      return { error: 'That website address doesn’t look right' }
    }
  }
  return { value: { name, link, site_url: site || null } }
}
