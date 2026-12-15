'use client'

import { useState } from 'react'
import { PendingButton } from '@/components/growth/PendingButton'

/**
 * Merge for a fix PR on /growth/fixes, with a confirm step: the first press
 * asks, the second merges. The head commit Rob saw travels with the form, so
 * anything pushed after the page loaded is never merged unseen.
 */
export function MergeButton({
  action,
  sha,
  prNumber,
  siteName,
  base,
}: {
  action: (formData: FormData) => Promise<void>
  sha: string | null
  prNumber: number | null
  siteName: string
  base: string
}) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="btn btn-primary">
        Merge{prNumber ? ` #${prNumber}` : ''}
      </button>
    )
  }
  return (
    <form
      action={action}
      className="flex w-full flex-wrap items-center gap-2 rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-3 py-2"
    >
      <input type="hidden" name="sha" value={sha ?? ''} />
      <p className="text-sm text-[color:var(--text)]">
        Merge into {siteName}&apos;s <span className="font-mono text-xs">{base}</span>? It goes live on the site once it deploys.
      </p>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={() => setAsking(false)} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <PendingButton variant="primary" pendingLabel="Merging…" className="btn-sm">
          Yes, merge it
        </PendingButton>
      </div>
    </form>
  )
}
