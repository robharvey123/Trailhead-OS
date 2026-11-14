import GoBackButton from '@/components/os/GoBackButton'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'

export const metadata = { title: 'Not found' }

/**
 * Shown when a sales page calls `notFound()`, for example a contact that has
 * left the list. It renders inside the sales layout, so the header stays.
 * Without it the seat landed on the full-screen page in `app/not-found.tsx`,
 * whose buttons lead to the OS dashboard it cannot open.
 */
export default function SalesNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center py-6">
      <div className="panel w-full max-w-lg">
        <EmptyState
          title="That record does not exist"
          description="It may have been removed from your list, or the link is out of date."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" className="tap" href="/sales/dashboard">
                Back to dashboard
              </Button>
              <GoBackButton fallbackHref="/sales/dashboard" className="tap" />
            </div>
          }
        />
      </div>
    </div>
  )
}
