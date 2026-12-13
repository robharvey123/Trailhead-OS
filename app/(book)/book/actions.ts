'use server'

import { headers } from 'next/headers'
import { rateLimit } from '@/lib/rate-limit'
import { cancelByToken, createBooking, rescheduleBooking } from '@/lib/booking/flow'
import { loadPublicPage } from '@/lib/booking/service'

async function ip(): Promise<string> {
  const h = await headers()
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || 'unknown'
}

async function limited(kind: string, limit: number): Promise<boolean> {
  return !rateLimit(`book:${kind}:${await ip()}`, limit, 10 * 60_000).ok
}

export interface BookInput {
  slug: string
  typeSlug: string
  start: string
  name: string
  email: string
  phone?: string
  company?: string
  answers: { label: string; answer: string }[]
  /** Honeypot. A person never sees it, so anything in it is a bot. */
  website?: string
}

/** Book a call from the public page. Returns the manage token on success. */
export async function bookAction(input: BookInput): Promise<{ error?: string; token?: string; joinUrl?: string | null }> {
  if (input.website) return { error: 'Could not book that time. Try again.' }
  if (await limited('create', 8)) return { error: 'Too many tries. Wait a few minutes and try again.' }
  const found = await loadPublicPage(String(input.slug ?? ''))
  const type = found?.types.find((t) => t.slug === input.typeSlug)
  if (!found || !type) return { error: 'This booking page is no longer taking bookings.' }
  const answers = Array.isArray(input.answers)
    ? input.answers.filter((a) => a && typeof a.label === 'string' && typeof a.answer === 'string').slice(0, 8)
    : []
  const result = await createBooking(type, String(input.start ?? ''), {
    name: String(input.name ?? ''),
    email: String(input.email ?? ''),
    phone: input.phone ? String(input.phone) : null,
    company: input.company ? String(input.company).slice(0, 200) : null,
    answers,
  })
  if (result.error) return { error: result.error }
  return { token: result.token, joinUrl: result.booking?.join_url ?? null }
}

export async function rescheduleAction(token: string, start: string): Promise<{ error?: string }> {
  if (await limited('move', 12)) return { error: 'Too many tries. Wait a few minutes and try again.' }
  const result = await rescheduleBooking(String(token ?? ''), String(start ?? ''))
  return result.error ? { error: result.error } : {}
}

export async function cancelAction(token: string, reason: string): Promise<{ error?: string }> {
  if (await limited('cancel', 12)) return { error: 'Too many tries. Wait a few minutes and try again.' }
  return cancelByToken(String(token ?? ''), reason ? String(reason).slice(0, 500) : null)
}
