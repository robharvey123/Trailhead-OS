import type { Metadata } from 'next'
import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildPublicRfi, inactiveContact, loadLiveRequest, recordOpen } from '@/lib/rfi/public'
import RfiClient from '@/components/rfi/client/RfiClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export const metadata: Metadata = {
  title: 'Information request',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
}

async function signedInToOs(): Promise<boolean> {
  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    return Boolean(data.user)
  } catch {
    return false
  }
}

export default async function RfiLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const live = await loadLiveRequest(token)

  if (!live) {
    const contact = await inactiveContact(token)
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-12 text-[18px] text-slate-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-icon.svg" alt="Trailhead Holdings" className="mb-8 h-10 w-10" />
        <h1 className="text-[26px] font-bold leading-tight">This link is no longer active</h1>
        <p className="mt-4 leading-relaxed">
          Please contact {contact.name} on{' '}
          <a className="font-semibold text-sky-800 underline underline-offset-4" href={`tel:${contact.phone.replace(/\s+/g, '')}`}>
            {contact.phone}
          </a>{' '}
          or{' '}
          <a className="font-semibold text-sky-800 underline underline-offset-4" href={`mailto:${contact.email}`}>
            {contact.email}
          </a>
          .
        </p>
      </main>
    )
  }

  const initial = await buildPublicRfi(live)
  // Rob previewing his own link should not count as the client opening it.
  if (!live.first_opened_at && !(await signedInToOs())) {
    after(() => recordOpen(live))
  }
  return <RfiClient token={token} initial={initial} />
}
