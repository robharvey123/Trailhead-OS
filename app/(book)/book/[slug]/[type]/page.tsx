import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import BookingClient from '@/components/booking/BookingClient'
import { availability } from '@/lib/booking/slots'
import {
  LOCATION_LABEL,
  bookingByToken,
  horizonEnd,
  loadBusy,
  loadOwnerSettings,
  loadPublicPage,
  rulesFor,
} from '@/lib/booking/service'
import { londonTodayKey } from '@/lib/tasks/dates'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { absolute: 'Book a call' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

/** Pick a day and time, then fill in the form. ?reschedule=<token> moves an existing booking. */
export default async function BookTypePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; type: string }>
  searchParams: Promise<{ reschedule?: string }>
}) {
  const { slug, type: typeSlug } = await params
  const { reschedule } = await searchParams
  const found = await loadPublicPage(slug)
  const type = found?.types.find((t) => t.slug === typeSlug)
  if (!found || !type) notFound()

  let moving: { token: string; start: string } | null = null
  let ignoreEventId: string | null = null
  if (reschedule) {
    const b = await bookingByToken(reschedule)
    if (b && b.status === 'confirmed' && b.user_id === type.user_id && new Date(b.start_at) > new Date()) {
      moving = { token: reschedule, start: b.start_at }
      ignoreEventId = b.calendar_event_id
    }
  }

  const now = new Date()
  const [settings, busy] = await Promise.all([
    loadOwnerSettings(type.user_id),
    loadBusy(type.user_id, londonTodayKey(now), horizonEnd(type, now), ignoreEventId),
  ])
  const days = availability(rulesFor(type), settings, busy, now)

  return (
    <BookingClient
      slug={found.page.slug}
      hostName={found.page.display_name || 'Book a call'}
      showBack={found.types.length > 1}
      type={{
        slug: type.slug,
        name: type.name,
        description: type.description,
        minutes: type.minutes,
        location: type.location,
        locationLabel: type.location === 'in_person' && type.location_detail ? type.location_detail : LOCATION_LABEL[type.location],
        questions: type.questions,
        brand: type.brand,
      }}
      days={days}
      moving={moving}
    />
  )
}
