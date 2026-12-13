// Booking shapes and labels. No server imports, so client components can use them.

export type BookingLocation = 'google_meet' | 'trailhead_call' | 'phone' | 'in_person'
export type BookingBrand = 'trailhead' | 'engineer_os' | 'mvp_cricket'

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

export const BRAND_LABEL: Record<BookingBrand, string> = {
  trailhead: 'Trailhead Holdings',
  engineer_os: 'Engineer OS',
  mvp_cricket: 'MVP Cricket',
}

/** Short names for a brand in shareable links: /book/<page>?for=engineer-os. */
export const BRAND_LINK: Record<BookingBrand, string> = {
  trailhead: 'consulting',
  engineer_os: 'engineer-os',
  mvp_cricket: 'mvp-cricket',
}

export function brandFromLink(value: string | null | undefined): BookingBrand | null {
  const hit = (Object.entries(BRAND_LINK) as [BookingBrand, string][]).find(([, v]) => v === value)
  return hit ? hit[0] : null
}

/** The public link for one brand's calls. Survives renaming a call's own link name. */
export function brandBookingUrl(origin: string, pageSlug: string, brand: BookingBrand): string {
  return `${origin}/book/${pageSlug}?for=${BRAND_LINK[brand]}`
}
