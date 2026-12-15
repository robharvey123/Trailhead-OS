'use client'

import { useCallback, useEffect, useState } from 'react'
import { PendingButton } from '@/components/growth/PendingButton'

export const BUILD_FORM_ID = 'build-selected-fixes'

/**
 * The tick boxes on each queued fix belong to this form through their `form`
 * attribute, so the rows keep their own Skip and Build now forms. This bar
 * counts the ticks, offers "all for one site", and sends the ticked fixes to
 * Claude Code in one run, one PR per fix.
 */
export function BuildSelectedBar({
  action,
  sites,
  max,
}: {
  action: (formData: FormData) => Promise<void>
  sites: Array<{ id: string; name: string; count: number }>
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

  useEffect(() => {
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | null
      if (t?.getAttribute('form') === BUILD_FORM_ID) recount()
    }
    document.addEventListener('change', onChange)
    return () => document.removeEventListener('change', onChange)
  }, [recount])

  const tickSite = (siteId: string) => {
    const site = boxes(siteId)
    const allOn = site.every((b) => b.checked)
    site.forEach((b) => (b.checked = !allOn))
    recount()
  }
  const clear = () => {
    boxes().forEach((b) => (b.checked = false))
    recount()
  }

  return (
    <form
      id={BUILD_FORM_ID}
      action={action}
      className="os-card sticky top-2 z-10 flex flex-wrap items-center gap-2 p-4"
    >
      <p className="mr-2 text-sm text-[color:var(--text)]">
        <span className="font-semibold">{count}</span> ticked
        <span className="text-[color:var(--text-3)]"> · each one becomes its own PR · up to {max} at once</span>
      </p>
      {sites.map((s) => (
        <button key={s.id} type="button" onClick={() => tickSite(s.id)} className="btn btn-ghost btn-sm">
          Tick all {s.name} ({s.count})
        </button>
      ))}
      {count > 0 ? (
        <button type="button" onClick={clear} className="btn btn-ghost btn-sm">
          Clear
        </button>
      ) : null}
      <div className="ml-auto">
        {count > 0 ? (
          <PendingButton variant="primary" pendingLabel="Starting…">
            Build {count} ticked
          </PendingButton>
        ) : (
          <span className="text-xs text-[color:var(--text-3)]">Tick fixes below to build several at once</span>
        )}
      </div>
    </form>
  )
}
