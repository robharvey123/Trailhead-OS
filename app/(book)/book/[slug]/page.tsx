import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import BookHeader from '@/components/booking/BookHeader'
import { LOCATION_LABEL, loadPublicPage } from '@/lib/booking/service'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { absolute: 'Book a call' },
  robots: { index: false, follow: false },
}

/** The kinds of call on offer. With only one, go straight to its times. */
export default async function BookingIndexPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const found = await loadPublicPage(slug)
  if (!found) notFound()
  const { page, types } = found
  if (types.length === 1) redirect(`/book/${page.slug}/${types[0]!.slug}`)
  const name = page.display_name || 'Book a call'

  return (
    <main className="mx-auto grid w-full max-w-[720px] gap-6 px-5 py-10 sm:py-16">
      <BookHeader name={name} brand={types.length && types.every((t) => t.brand === types[0]!.brand) ? types[0]!.brand : 'trailhead'} headline={page.headline || 'Pick the kind of call, then a time that suits you.'} />
      {types.length === 0 ? (
        <div className="os-card p-6 text-sm text-[var(--text-2)]">No calls are open for booking right now.</div>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {types.map((t) => (
            <li key={t.id}>
              <Link
                href={`/book/${page.slug}/${t.slug}`}
                className="os-card flex items-center justify-between gap-4 p-5 no-underline transition-colors hover:border-[var(--accent)]"
              >
                <span className="grid min-w-0 gap-1">
                  <span className="text-base font-semibold text-[var(--text)]">{t.name}</span>
                  {t.description ? <span className="text-sm text-[var(--text-2)]">{t.description}</span> : null}
                  <span className="text-xs text-[var(--text-3)]">
                    {t.minutes} min · {LOCATION_LABEL[t.location]}
                  </span>
                </span>
                <span aria-hidden className="shrink-0 text-lg text-[var(--accent-strong)]">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
