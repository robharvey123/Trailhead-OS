// Booking page, server side. The public pages have no session, so everything
// here runs with the service role and checks what it is given: the page and
// type must be active, the slot must still be free, and a guest acts on a
// booking only through its 256-bit token (stored hashed).

import { createHash, randomBytes } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { resolvePlannerSettings, type PlannerSettings } from '@/lib/planner/settings'
import { addDays, londonTodayKey } from '@/lib/tasks/dates'
import { dayBounds } from '@/lib/planner/time'
import { daySlots, type BusyEvent, type SlotRules } from './slots'

export * from './types'
import { DEFAULT_BRANDS, type Booking, type BookingPage, type BookingQuestion, type BookingType, type BrandRow } from './types'

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export function rulesFor(t: Pick<BookingType, 'minutes' | 'buffer_minutes' | 'notice_minutes' | 'horizon_days' | 'use_sales_block'>): SlotRules {
  return {
    minutes: t.minutes,
    bufferMinutes: t.buffer_minutes,
    noticeMinutes: t.notice_minutes,
    horizonDays: t.horizon_days,
    useSalesBlock: t.use_sales_block,
  }
}

export function normaliseQuestions(raw: unknown): BookingQuestion[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((q) => (q && typeof q === 'object' ? (q as Record<string, unknown>) : null))
    .filter((q): q is Record<string, unknown> => Boolean(q && typeof q.label === 'string' && q.label.trim()))
    .slice(0, 8)
    .map((q) => ({ label: String(q.label).trim().slice(0, 200), required: q.required === true }))
}

function asType(row: Record<string, unknown>): BookingType {
  return { ...(row as unknown as BookingType), questions: normaliseQuestions(row.questions) }
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** The owner's brands, or the original three until the brands SQL runs or none are saved. */
export async function loadBrands(userId: string): Promise<BrandRow[]> {
  const { data, error } = await supabaseService
    .from('booking_brands')
    .select('id, key, link, name, site_url, sort_order')
    .eq('user_id', userId)
    .order('sort_order')
    .order('created_at')
  if (error || !data?.length) return DEFAULT_BRANDS
  return data as BrandRow[]
}

export async function loadPublicPage(slug: string): Promise<{ page: BookingPage; types: BookingType[]; brands: BrandRow[] } | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) return null
  const { data: page, error } = await supabaseService.from('booking_pages').select('*').eq('slug', slug).eq('active', true).maybeSingle()
  if (error || !page) return null
  const { data: types } = await supabaseService
    .from('booking_types')
    .select('*')
    .eq('user_id', page.user_id)
    .eq('active', true)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  const brands = await loadBrands(page.user_id as string)
  return { page: page as BookingPage, types: ((types ?? []) as Record<string, unknown>[]).map(asType), brands }
}

export async function loadOwnerSettings(userId: string): Promise<PlannerSettings> {
  const { data } = await supabaseService.from('planner_settings').select('settings').eq('user_id', userId).maybeSingle()
  return resolvePlannerSettings(data?.settings)
}

/** Meetings in the owner's calendar between two days (London), for free/busy. */
export async function loadBusy(userId: string, fromKey: string, toKey: string, ignoreEventId?: string | null): Promise<BusyEvent[]> {
  const { data, error } = await supabaseService
    .from('calendar_events')
    .select('id, start_at, end_at, all_day')
    .eq('user_id', userId)
    .lt('start_at', dayBounds(toKey).end)
    .gt('end_at', dayBounds(fromKey).start)
    .limit(2000)
  if (error) throw new Error(error.message)
  return ((data ?? []) as (BusyEvent & { id: string })[]).filter((e) => e.id !== ignoreEventId)
}

export async function bookingByToken(token: string): Promise<Booking | null> {
  if (!token || token.length < 20 || token.length > 100) return null
  const { data } = await supabaseService.from('bookings').select('*').eq('token_hash', hashToken(token)).maybeSingle()
  return (data as Booking | null) ?? null
}

/** Is this start still free for this type? Checked again at the moment of booking. */
export async function slotIsFree(type: BookingType, startIso: string, now: Date, ignoreEventId?: string | null): Promise<boolean> {
  const start = new Date(startIso)
  if (Number.isNaN(start.getTime())) return false
  const { londonKeyOf } = await import('@/lib/tasks/reminders')
  const dateKey = londonKeyOf(start.toISOString())
  const settings = await loadOwnerSettings(type.user_id)
  const busy = await loadBusy(type.user_id, dateKey, dateKey, ignoreEventId)
  const slots = daySlots(dateKey, rulesFor(type), settings, busy, now)
  return slots.some((s) => new Date(s).getTime() === start.getTime())
}

export function horizonEnd(type: BookingType, now: Date): string {
  return addDays(londonTodayKey(now), type.horizon_days)
}

