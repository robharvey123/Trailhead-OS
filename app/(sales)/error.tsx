'use client'

import { useEffect } from 'react'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'

/**
 * Error boundary for the Sales seat. It renders inside the sales layout, so the
 * header and its navigation stay and the caller can move to another page.
 * The way back is the sales dashboard: the seat cannot open the OS.
 */
export default function SalesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('Sales route error:', error)
  }, [error])

  return (
    <div className="flex min-h-[60vh] items-center justify-center py-6">
      <div className="panel w-full max-w-lg" role="alert">
        <EmptyState
          title="This page could not be loaded"
          description="Something went wrong while fetching or drawing this page. Anything you have already logged is saved."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" className="tap" onClick={reset}>
                Try again
              </Button>
              <Button variant="secondary" className="tap" href="/sales/dashboard">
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
