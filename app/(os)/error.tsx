'use client'

import { useEffect } from 'react'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'

/**
 * Error boundary for the whole authenticated OS. It catches an unhandled error
 * on any OS page and renders inside the OS layout, so the sidebar and top bar
 * stay and the user can carry on elsewhere.
 *
 * It cannot catch an error thrown by the OS layout itself. That one goes to
 * `app/global-error.tsx`.
 */
export default function OsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('OS route error:', error)
  }, [error])

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="os-card w-full max-w-lg" role="alert">
        <EmptyState
          title="This page could not be loaded"
          description="Something went wrong while fetching or drawing this page. Nothing you entered elsewhere is affected, and the rest of the OS is still working."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" onClick={reset}>
                Try again
              </Button>
              <Button variant="secondary" href="/dashboard">
                Back to dashboard
              </Button>
            </div>
          }
        />
        {error.digest ? (
          <p className="os-mono border-t border-[var(--border)] px-6 py-3 text-center text-xs text-[var(--text-3)]">
            Reference: {error.digest}
          </p>
        ) : null}
      </div>
    </div>
  )
}
