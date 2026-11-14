import GoBackButton from '@/components/os/GoBackButton'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'

export const metadata = { title: 'Not found' }

/**
 * Shown when an OS page calls `notFound()`: a project, invoice or contact id
 * that no longer resolves. Because this file sits in the route group it
 * renders inside the OS layout, so the sidebar and top bar stay. Without it
 * the call fell through to `app/not-found.tsx`, a full-screen page outside the
 * shell.
 *
 * A URL that matches no route at all still gets `app/not-found.tsx`. Next has
 * no way to pick a route group for a path it cannot match.
 */
export default function OsNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="os-card w-full max-w-lg">
        <EmptyState
          title="That record does not exist"
          description="It may have been deleted, or the link is out of date."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" href="/dashboard">
                Back to dashboard
              </Button>
              <GoBackButton fallbackHref="/dashboard" />
            </div>
          }
        />
      </div>
    </div>
  )
}
