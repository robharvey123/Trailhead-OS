'use client'

import { useEffect, useState } from 'react'
import { isColumnVisible, type ColumnMeta, type ColumnVisibility } from '@/lib/crm/table-columns'

interface ColumnPickerProps {
  columns: ColumnMeta[]
  visibility: ColumnVisibility
  onChange: (id: string, shown: boolean) => void
  onReset: () => void
  saveError?: string
}

export default function ColumnPicker({ columns, visibility, onChange, onReset, saveError }: ColumnPickerProps) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const shown = columns.filter((c) => isColumnVisible(c, visibility)).length

  return (
    <div className="relative">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
      >
        ▥ Columns <span className="td-num">{shown}/{columns.length}</span>
      </button>
      {open ? (
        <>
          {/* click-away layer */}
          <button type="button" aria-label="Close columns" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <div className="panel absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-[240px] max-w-[calc(100vw-32px)] p-2 shadow-[var(--shadow-lg)]!">
            <p className="field-label px-2 pb-1.5 pt-1">Show columns</p>
            <ul className="max-h-[60vh] overflow-y-auto">
              {columns.map((c) => (
                <li key={c.id}>
                  <label className={`flex items-center gap-2.5 rounded-[var(--radius-control)] px-2 py-2 text-[13px] ${c.locked ? 'text-[var(--text-3)]' : 'cursor-pointer text-[var(--text)] hover:bg-[var(--surface-2)]'}`}>
                    <input
                      type="checkbox"
                      checked={isColumnVisible(c, visibility)}
                      disabled={c.locked}
                      onChange={(e) => onChange(c.id, e.target.checked)}
                    />
                    <span className="flex-1">{c.label}</span>
                    {c.locked ? <span className="td-num">always</span> : null}
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--border)] px-2 pt-2">
              <span className="td-num">Tap a cell to edit it</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>Reset</button>
            </div>
            {saveError ? <p className="px-2 pt-1.5 text-xs text-[var(--red-strong)]">{saveError}</p> : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
