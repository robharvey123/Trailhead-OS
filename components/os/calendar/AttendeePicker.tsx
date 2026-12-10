'use client'

import { useId, useMemo, useState } from 'react'
import type { Contact } from '@/lib/types'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function attendeeList(raw: string): string[] {
  return Array.from(new Set(raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => EMAIL.test(s))))
}

/**
 * Invitees for a new event: search contacts by name, company or email, or type
 * any address and press Enter. Stored as a comma-separated string so the form
 * payload is unchanged.
 */
export default function AttendeePicker({
  value,
  onChange,
  contacts,
}: {
  value: string
  onChange: (next: string) => void
  contacts: Contact[]
}) {
  const uid = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const chosen = attendeeList(value)

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return contacts
      .filter((c) => c.email && !chosen.includes(c.email.toLowerCase()))
      .filter((c) => [c.name, c.company ?? '', c.email ?? ''].join(' ').toLowerCase().includes(q))
      .slice(0, 8)
  }, [contacts, query, chosen])

  const typedEmail = EMAIL.test(query.trim()) && !chosen.includes(query.trim().toLowerCase()) ? query.trim() : null

  function add(email: string) {
    onChange([...chosen, email.toLowerCase()].join(', '))
    setQuery('')
    setActive(0)
  }

  function remove(email: string) {
    onChange(chosen.filter((e) => e !== email).join(', '))
  }

  const nameFor = (email: string) => contacts.find((c) => c.email?.toLowerCase() === email)?.name

  return (
    <div className="relative">
      <label className="field-label block" htmlFor={`${uid}-input`}>Attendees</label>
      {chosen.length ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {chosen.map((email) => (
            <span key={email} className="inline-flex items-center gap-1 rounded-pill border border-[color:var(--border)] bg-[var(--surface)] py-1 pl-2.5 pr-1 text-xs text-[color:var(--text-2)]">
              {nameFor(email) ? <strong className="font-semibold text-[color:var(--text)]">{nameFor(email)}</strong> : null}
              {email}
              <button type="button" onClick={() => remove(email)} aria-label={`Remove ${email}`} className="tap rounded-full px-1 hover:bg-[var(--surface-2)]">×</button>
            </span>
          ))}
        </div>
      ) : null}
      <input
        id={`${uid}-input`}
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-controls={`${uid}-list`}
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
            const pick = matches[active]?.email ?? typedEmail
            if (pick) {
              e.preventDefault()
              add(pick)
            } else if (e.key !== 'Tab' && query.trim()) {
              e.preventDefault()
            }
          } else if (e.key === 'Backspace' && !query && chosen.length) {
            remove(chosen[chosen.length - 1])
          }
        }}
        placeholder="Search contacts or type an email"
        className="os-input w-full px-4 py-3 text-sm"
      />
      {open && (matches.length > 0 || (query.trim() && !typedEmail)) ? (
        <ul id={`${uid}-list`} role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-card border border-[color:var(--border)] bg-[var(--bg)] py-1 shadow-lg">
          {matches.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                if (c.email) add(c.email)
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? 'bg-[var(--surface-2)]' : ''}`}
            >
              <span className="font-medium">{c.name}</span>
              <span className="ml-2 text-xs text-[color:var(--text-3)]">{[c.company, c.email].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[color:var(--text-3)]">No contact with an email matches. Type a full email address to invite someone else.</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}
