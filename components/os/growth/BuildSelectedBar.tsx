'use client'

import { useCallback, useEffect, useState } from 'react'
import { PendingButton } from '@/components/growth/PendingButton'

export const BUILD_FORM_ID = 'build-selected-fixes'

/**
 * The tick boxes on each queued fix belong to this form through their `form`
 * attribute, so the rows keep their own Skip and Build now forms. This bar
 * counts the ticks and sends the ticked fixes to Claude Code in one run, one
 * PR per fix. "Tick all" for a site lives in that site's group (SiteTickAll).
 */
export function BuildSelectedBar({
  action,
  max,
}: {
  action: (formData: FormData) => Promise<void>
  max: number
}) {
  const [count, setCount] = useState(0)

  const boxes = useCallback(
    (siteId?: string) =>
      Array.from(
        document.querySelectorAll<HTMLInputElement>(
          `input[type="checkbox"][form="${BUILD_FORM_ID}"]${siteId ? `[data-site="${siteId}"]` : ''}`
        )
      ),
    []
  )
  const recount = useCallback(() => setCount(boxes().filter((b) => b.checked).length), [boxes])
  const tooMany = count > max

  useEffect(() => {
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | null
      if (t?.getAttribute('form') === BUILD_FORM_ID) recount()
    }
    document.addEventListener('change', onChange)
    return () => document.removeEventListener('change', onChange)
  }, [recount])

  const clear = () => {
    boxes().forEach((b) => (b.checked = false))
    recount()
  }

  return (
    <form
      id={BUILD_FORM_ID}
      action={action}
      className={`sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-card border p-3 pl-4 shadow-[var(--shadow-sm)] transition ${
        count > 0
          ? 'border-[color:var(--accent)] bg-[var(--accent-dim)]'
          : 'border-[color:var(--border)] bg-[var(--bg)]'
      }`}
    >
      <p className="text-sm text-[color:var(--text)]">
        {count > 0 ? (
          <>
            <span className="font-semibold">{count} ticked.</span>{' '}
            <span className={tooMany ? 'text-[var(--red-strong)]' : 'text-[color:var(--text-2)]'}>
              {tooMany ? `Only the first ${max} build in one go.` : 'Each one becomes its own PR for you to review.'}
            </span>
          </>
        ) : (
          <span className="text-[color:var(--text-2)]">
            Tick fixes below, or use <span className="font-medium">Tick all</span> on a site, to build several at once (up to {max}).
          </span>
        )}
      </p>
      {count > 0 ? (
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={clear} className="btn btn-ghost btn-sm">
            Clear
          </button>
          <PendingButton variant="primary" pendingLabel="Starting…">
            Build {Math.min(count, max)} ticked
          </PendingButton>
        </div>
      ) : null}
    </form>
  )
}
