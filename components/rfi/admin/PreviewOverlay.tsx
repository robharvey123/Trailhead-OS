'use client'

import { useEffect } from 'react'
import RfiClient from '@/components/rfi/client/RfiClient'
import type { PublicRfi } from '@/lib/rfi/public'

/** Full-screen "Preview as client". Renders the real client page with saving switched off. */
export default function PreviewOverlay({ rfi, onClose }: { rfi: PublicRfi | null; onClose: () => void }) {
  useEffect(() => {
    if (!rfi) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', key)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', key)
      document.body.style.overflow = prev
    }
  }, [rfi, onClose])

  if (!rfi) return null
  return (
    <div role="dialog" aria-modal="true" aria-label="Preview as client" className="fixed inset-0 z-[100] overflow-y-auto bg-white">
      <button
        type="button"
        onClick={onClose}
        className="fixed right-4 bottom-4 z-[101] rounded-full bg-slate-900 px-5 py-3 text-[16px] font-semibold text-white shadow-lg focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300"
      >
        Close preview
      </button>
      <RfiClient token="preview" initial={rfi} preview />
    </div>
  )
}
