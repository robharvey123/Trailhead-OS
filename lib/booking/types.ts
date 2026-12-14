// Booking shapes and labels. No server imports, so client components can use them.

export type BookingLocation = 'google_meet' | 'trailhead_call' | 'phone' | 'in_person'
/** A brand's key (booking_brands.key). The originals are trailhead, engineer_os and mvp_cricket. */
export type BookingBrand = string

export interface BookingQuestion {
  label: string
  required: boolean
}

export interface BookingPage {
  user_id: string
  slug: string
  display_name: string | null
  headline: string | null
  active: boolean
}

export interface BookingType {
  id: string
  user_id: string
  slug: string
  name: string
  description: string | null
  minutes: number
  location: BookingLocation
  location_detail: string | null
  questions: BookingQuestion[]
  buffer_minutes: number
  notice_minutes: number
  horizon_days: number
  use_sales_block: boolean
  brand: BookingBrand
  active: boolean
  sort_order: number
}

export interface Booking {
  id: string
  user_id: string
  type_id: string | null
  type_name: string
  guest_name: string
  guest_email: string
  guest_phone: string | null
  guest_company: string | null
  answers: { label: string; answer: string }[]
  start_at: string
  end_at: string
  status: 'confirmed' | 'cancelled'
  location: BookingLocation
  join_url: string | null
  calendar_event_id: string | null
  contact_id: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  cancelled_by: 'guest' | 'owner' | null
  created_at: string
}

export const LOCATION_LABEL: Record<BookingLocation, string> = {
  google_meet: 'Google Meet',
  trailhead_call: 'Video call (link by email)',
  phone: 'Phone call',
  in_person: 'In person',
}


export interface BrandRow {
  id?: string
  key: string
  link: string
  name: string
  site_url: string | null
  sort_order: number
}

/** Used until the brands SQL runs, and for anyone with no brands saved. */
export const DEFAULT_BRANDS: BrandRow[] = [
  { key: 'trailhead', link: 'consulting', name: 'Trailhead Holdings', site_url: 'https://www.trailheadholdings.uk', sort_order: 0 },
  { key: 'engineer_os', link: 'engineer-os', name: 'Engineer OS', site_url: 'https://engineeros.uk', sort_order: 1 },
  { key: 'mvp_cricket', link: 'mvp-cricket', name: 'MVP Cricket', site_url: 'https://mvpcricket.app', sort_order: 2 },
]

export function brandName(brands: BrandRow[], key: string | null | undefined): string {
  return brands.find((b) => b.key === key)?.name ?? DEFAULT_BRANDS.find((b) => b.key === key)?.name ?? 'Trailhead Holdings'
}

/** The brand a ?for= link name points at. */
export function brandByLink(brands: BrandRow[], link: string | null | undefined): BrandRow | null {
  return link ? brands.find((b) => b.link === link) ?? null : null
}

/** The public link for one brand's calls. Survives renaming a call's own link name. */
export function brandBookingUrl(origin: string, pageSlug: string, link: string): string {
  return `${origin}/book/${pageSlug}?for=${link}`
}
