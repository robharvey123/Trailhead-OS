'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { filterRows, sortRows, type Cell } from '@/lib/growth/chart-filters'

export type { Cell }

/**
 * Full-page views for Growth tables. `FullPageOverlay` covers the screen with
 * a title bar and a Close button (Esc works too) and stops the page behind it
 * scrolling. `Expandable` shows its children inline with an Expand button that
 * opens the same content full page. `FullPageTable` is the chart "Show as a
 * table" view: sortable columns and a search box.
 */
export function FullPageOverlay({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col bg-[var(--surface)]">
      <div className="flex items-start justify-between gap-4 border-b border-[color:var(--border)] bg-[var(--bg)] px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-[color:var(--text)]">{title}</h2>
          {subtitle ? <p className="text-xs text-[color:var(--text-3)]">{subtitle}</p> : null}
        </div>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm shrink-0" autoFocus>
          Close <span className="text-[color:var(--text-3)]">Esc</span>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">{children}</div>
    </div>
  )
}

export function ExpandButton({ onClick, label = 'Full page' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-chip border border-[color:var(--border)] px-2.5 py-1 text-xs font-medium text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--accent-strong)]"
    >
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
      </svg>
      {label}
    </button>
  )
}

/** Inline content with a Full page button. The same children render in the overlay. */
export function Expandable({
  title,
  subtitle,
  children,
  className = '',
}: {
  title: string
  subtitle?: string
  children: ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`relative ${className}`}>
      <div className="absolute right-3 top-3 z-[1]">
        <ExpandButton onClick={() => setOpen(true)} />
      </div>
      {children}
      {open ? (
        <FullPageOverlay title={title} subtitle={subtitle} onClose={() => setOpen(false)}>
          <div className="os-card p-5 [&_.max-w-\[16rem\]]:max-w-none">{children}</div>
        </FullPageOverlay>
      ) : null}
    </div>
  )
}

const int = new Intl.NumberFormat('en-GB')
const fmt = (c: Cell) => (c === null ? '—' : typeof c === 'number' ? int.format(c) : c)

export function FullPageTable({
  title,
  subtitle,
  head,
  rows,
  onClose,
}: {
  title: string
  subtitle?: string
  head: string[]
  rows: Cell[][]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ col: number; asc: boolean } | null>(null)
  const shown = useMemo(() => {
    const f = filterRows(rows, query)
    return sort ? sortRows(f, sort.col, sort.asc) : f
  }, [rows, query, sort])

  const toggle = (col: number) =>
    setSort((s) => (s?.col === col ? { col, asc: !s.asc } : { col, asc: col === 0 }))

  return (
    <FullPageOverlay title={title} subtitle={subtitle} onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search this table"
          className="os-input w-full max-w-xs px-3 py-2 text-sm"
          aria-label="Search this table"
        />
        <span className="text-xs text-[color:var(--text-3)]">
          {shown.length === rows.length ? `${rows.length} rows` : `${shown.length} of ${rows.length} rows`} · click a heading to sort
        </span>
      </div>
      <div className="os-card overflow-auto p-0">
        <table className="data-table w-full text-sm">
          <thead className="sticky top-0 z-[1] bg-[var(--bg)]">
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i > 0 ? 'text-right' : undefined}>
                  <button
                    type="button"
                    onClick={() => toggle(i)}
                    className={`inline-flex items-center gap-1 hover:text-[color:var(--text)] ${i > 0 ? 'w-full justify-end' : ''}`}
                  >
                    {h}
                    {sort?.col === i ? <span aria-hidden="true">{sort.asc ? '↑' : '↓'}</span> : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={j > 0 ? 'text-right tabular-nums' : undefined}>
                    {fmt(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FullPageOverlay>
  )
}
