'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { generatePresetReportAction } from '@/app/(os)/engagements/[id]/reports/actions'
import type { ReportPreset } from '@/lib/reports/generate'
import { shortRange } from '@/lib/reports/format'

function usePresetRunner(engagementId: string) {
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<ReportPreset['id'] | null>(null)
  const [error, setError] = useState('')
  function run(id: ReportPreset['id']) {
    setError('')
    setBusy(id)
    startTransition(async () => {
      // On success the action redirects to the finished report.
      const res = await generatePresetReportAction(engagementId, id)
      if (res?.error) {
        setError(res.error)
        setBusy(null)
      }
    })
  }
  return { pending, busy, error, run }
}

/** Four cards, one click each: builds the report and opens it ready to send. */
export function ReportPresetCards({ engagementId, presets }: { engagementId: string; presets: ReportPreset[] }) {
  const { pending, busy, error, run } = usePresetRunner(engagementId)
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={pending}
            onClick={() => run(p.id)}
            className="os-card group flex flex-col items-start gap-1 px-4 py-3.5 text-left transition-colors hover:border-[var(--accent)] disabled:cursor-default disabled:opacity-60"
          >
            <span className="os-label">{p.kind === 'monthly_client' ? 'Monthly' : 'Weekly'}</span>
            <span className="text-[15px] font-semibold text-[var(--text)]">{busy === p.id ? 'Building report…' : p.label}</span>
            <span className="text-xs text-[var(--text-3)]">{shortRange(p.start, p.end)}</span>
            <span className="mt-1 text-xs font-semibold text-[var(--accent-strong)] group-hover:underline">{busy === p.id ? 'Gathering the period…' : 'Create report ›'}</span>
          </button>
        ))}
      </div>
      {error ? <p className="mt-2 text-sm text-[var(--red-strong)]">{error}</p> : null}
    </div>
  )
}

/** A header button with the same four periods in a menu, for the engagement page. */
export function ReportPresetMenu({ engagementId, presets, label = 'Client report' }: { engagementId: string; presets: ReportPreset[]; label?: string }) {
  const { pending, busy, error, run } = usePresetRunner(engagementId)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={open} disabled={pending} onClick={() => setOpen((v) => !v)}>
        {busy ? 'Building report…' : `${label} ▾`}
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-[calc(100%+4px)] z-[41] min-w-[240px] overflow-hidden rounded-control border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-lg)]">
          {presets.map((p) => (
            <button
              key={p.id}
              role="menuitem"
              type="button"
              disabled={pending}
              onClick={() => { setOpen(false); run(p.id) }}
              className="flex w-full items-baseline justify-between gap-4 rounded-control px-2.5 py-2 text-left text-sm text-[var(--text)] hover:bg-[var(--surface-2)]"
            >
              <span>{p.label}</span>
              <span className="text-xs text-[var(--text-3)]">{shortRange(p.start, p.end)}</span>
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p className="absolute right-0 top-[calc(100%+4px)] w-64 rounded-control border border-[var(--border)] bg-[var(--bg)] p-2 text-xs text-[var(--red-strong)] shadow-[var(--shadow-lg)]">{error}</p> : null}
    </div>
  )
}
