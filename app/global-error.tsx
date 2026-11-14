'use client'

import { useEffect } from 'react'
import AuthShell from '@/components/os/AuthShell'
import { buttonClass } from '@/components/ui/Button'
// A global error replaces the root layout, so nothing it imported is on the
// page any more. The token sheet has to be pulled in here.
import './globals.css'

/**
 * Last-resort boundary: an error thrown by a layout, which no `error.tsx` can
 * catch because the boundary sits inside the layout that failed. The OS layout
 * reads the profile and six badge counts on every navigation, so this is the
 * screen a failure there lands on.
 *
 * It renders its own `<html>` and `<body>` and takes nothing from the root
 * layout. The Inter font variables are not set here, so the tokens fall back
 * to the system face; the Georgia title is unaffected. `AuthShell` brings its
 * own `.thmock.th-dark` wrapper, logo and card, and needs no shell around it.
 *
 * "Back to dashboard" is a plain anchor with a full page load on purpose: the
 * client router may be the thing that broke.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('Global error:', error)
  }, [error])

  return (
    <html lang="en-GB">
      <body className="antialiased">
        <title>Something went wrong | Trailhead OS</title>
        <AuthShell
          title="Trailhead OS could not load"
          description="Something went wrong before the page could be drawn, so there is nothing to show yet. Your data is not affected. Trying again usually clears it."
        >
          <div className="mt-6 flex flex-wrap gap-3" role="alert">
            <button type="button" className={buttonClass('primary')} onClick={reset}>
              Try again
            </button>
            {/* A plain anchor, not a Link: a full page load, in case the router is what failed. */}
            <a href="/dashboard" className={buttonClass('secondary')}>
              Back to dashboard
            </a>
          </div>
          {error.digest ? (
            <p className="os-mono mt-6 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-3)]">
              Reference: {error.digest}
            </p>
          ) : null}
        </AuthShell>
      </body>
    </html>
  )
}
