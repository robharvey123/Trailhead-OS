'use client'

import { useRef, useState, type ReactNode } from 'react'

/**
 * Inline cell editors for the CRM list tables. Both stop click propagation so
 * editing a cell never opens the row's record.
 */

interface EditableTextProps {
  value: string | null | undefined
  /** Resolve to save. Throw to keep the editor open (the parent shows the error). */
  onSave: (next: string | null) => Promise<void> | void
  label: string
  /** What the cell shows when not editing. Defaults to the value or a dash. */
  display?: ReactNode
  type?: 'text' | 'email' | 'tel' | 'url' | 'number'
  inputMode?: 'text' | 'email' | 'tel' | 'url' | 'numeric'
  placeholder?: string
  /** Return an error message to block the save. */
  validate?: (next: string) => string | null
  /** id of a <datalist> with suggestions. */
  list?: string
  /** A small link after the value (mailto, tel, website) that does not start editing. */
  action?: { href: string; label: string; icon: string; external?: boolean }
}

export function EditableText({
  value,
  onSave,
  label,
  display,
  type = 'text',
  inputMode,
  placeholder,
  validate,
  list,
  action,
}: EditableTextProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // Refs, not state: Enter then blur (or Escape then blur) fire in the same tick.
  const busy = useRef(false)
  const done = useRef(false)

  function start() {
    done.current = false
    setDraft(value ?? '')
    setError('')
    setEditing(true)
  }

  function close() {
    done.current = true
    setEditing(false)
  }

  async function commit() {
    if (busy.current || done.current) return
    const next = draft.trim()
    if (next === (value ?? '').trim()) {
      close()
      return
    }
    const problem = validate?.(next) ?? null
    if (problem) {
      setError(problem)
      return
    }
    busy.current = true
    setSaving(true)
    try {
      await onSave(next === '' ? null : next)
      close()
    } catch {
      // parent reports the failure; leave the editor open with the draft
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <div onClick={(e) => e.stopPropagation()} className="min-w-[150px]">
        <input
          autoFocus
          className="inline-input"
          type={type}
          inputMode={inputMode}
          list={list}
          value={draft}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          disabled={saving}
          onChange={(e) => { setDraft(e.target.value); setError('') }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void commit() }
            if (e.key === 'Escape') { e.preventDefault(); close() }
          }}
          onBlur={() => { void commit() }}
        />
        {error ? <p className="mt-1 text-[11px] text-[var(--red-strong)]">{error}</p> : null}
      </div>
    )
  }

  const empty = value == null || value === ''
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        className={`inline-edit ${empty ? 'is-empty' : ''}`}
        onClick={(e) => { e.stopPropagation(); start() }}
        aria-label={`Edit ${label}`}
        title={`Edit ${label.toLowerCase()}`}
      >
        {display ?? (empty ? '—' : value)}
      </button>
      {action && !empty ? (
        <a
          className="inline-action"
          href={action.href}
          aria-label={action.label}
          title={action.label}
          target={action.external ? '_blank' : undefined}
          rel={action.external ? 'noreferrer' : undefined}
          onClick={(e) => e.stopPropagation()}
        >
          {action.icon}
        </a>
      ) : null}
    </div>
  )
}

interface EditableSelectProps {
  value: string
  options: Array<{ value: string; label: string }>
  onSave: (next: string) => Promise<void> | void
  label: string
  /** The resting look of the cell (a badge, a name). The native select sits invisibly on top. */
  children: ReactNode
}

/**
 * A native <select> laid invisibly over the cell's normal look: one tap opens
 * the phone's own picker, and keyboard users still get a real select.
 */
export function EditableSelect({ value, options, onSave, label, children }: EditableSelectProps) {
  const [saving, setSaving] = useState(false)
  return (
    <span className={`inline-select ${saving ? 'opacity-60' : ''}`} onClick={(e) => e.stopPropagation()}>
      {children}
      <select
        aria-label={label}
        title={`Change ${label.toLowerCase()}`}
        value={value}
        disabled={saving}
        onChange={async (e) => {
          const next = e.target.value
          if (next === value) return
          setSaving(true)
          try { await onSave(next) } catch { /* parent reports */ } finally { setSaving(false) }
        }}
      >
        {options.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    </span>
  )
}
