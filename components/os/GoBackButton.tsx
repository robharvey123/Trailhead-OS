'use client'

import { useRouter } from 'next/navigation'
import Button from '@/components/ui/Button'

/**
 * "Go back" for the not-found pages: returns to wherever the dead link was
 * clicked. A link opened in a new tab has no history to go back to, so it
 * falls back to `fallbackHref`.
 */
export default function GoBackButton({
  fallbackHref,
  className,
}: {
  fallbackHref: string
  className?: string
}) {
  const router = useRouter()

  return (
    <Button
      variant="secondary"
      className={className}
      onClick={() => {
        if (window.history.length > 1) {
          router.back()
        } else {
          router.push(fallbackHref)
        }
      }}
    >
      Go back
    </Button>
  )
}
