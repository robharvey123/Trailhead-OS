'use client'

import { BUILD_FORM_ID } from './BuildSelectedBar'

/**
 * "Tick all" for one site's group on /growth/fixes. Ticks every queued fix for
 * the site, or clears them if they are all ticked already, and fires a change
 * event on each box so BuildSelectedBar recounts.
 */
export function SiteTickAll({ siteId, count }: { siteId: string; count: number }) {
  const toggle = () => {
    const boxes = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        `input[type="checkbox"][form="${BUILD_FORM_ID}"][data-site="${siteId}"]`
      )
    )
    const allOn = boxes.length > 0 && boxes.every((b) => b.checked)
    for (const b of boxes) {
      b.checked = !allOn
      b.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }
  return (
    <button type="button" onClick={toggle} className="btn btn-ghost btn-sm">
      Tick all {count}
    </button>
  )
}
