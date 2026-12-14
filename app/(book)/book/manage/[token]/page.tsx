import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import ManageBooking from '@/components/booking/ManageBooking'
import { LOCATION_LABEL, bookingByToken, brandName, loadBrands } from '@/lib/booking/service'
import { supabaseService } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { absolute: 'Your booking' },
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
}

/** A guest's own booking, reached only by the token in their emails. */
export default async function ManageBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const booking = await bookingByToken(token)
  if (!booking) notFound()

  const [{ data: page }, { data: type }] = await Promise.all([
    supabaseService.from('booking_pages').select('slug, display_name, active').eq('user_id', booking.user_id).maybeSingle(),
    booking.type_id
      ? supabaseService.from('booking_types').select('slug, active, brand, location_detail').eq('id', booking.type_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const canMove = Boolean(page?.active && type?.active && booking.status === 'confirmed' && new Date(booking.start_at) > new Date())

  return (
    <ManageBooking
      token={token}
      hostName={(page?.display_name as string | null) || 'Trailhead'}
      brand={brandName(await loadBrands(booking.user_id), (type?.brand as string | undefined) ?? 'trailhead')}
      booking={{
        typeName: booking.type_name,
        start: booking.start_at,
        end: booking.end_at,
        status: booking.status,
        cancelledBy: booking.cancelled_by,
        where: booking.location === 'in_person' && type?.location_detail ? (type.location_detail as string) : LOCATION_LABEL[booking.location],
        joinUrl: booking.join_url,
        guestName: booking.guest_name,
        past: new Date(booking.end_at) <= new Date(),
      }}
      rescheduleHref={canMove && page && type ? `/book/${page.slug}/${type.slug}?reschedule=${encodeURIComponent(token)}` : null}
    />
  )
}
