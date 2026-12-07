'use client'

import type { ExpenseAccountOption } from '@/lib/books/expense-accounts'

/** Picks the Books account a cost is coded to: the most used first, then every other expense account by group. */
export default function ExpenseAccountSelect({
  options,
  value,
  onChange,
  className = 'os-select w-full',
  placeholder,
  ariaLabel = 'Account',
}: {
  options: ExpenseAccountOption[]
  value: string
  onChange: (code: string) => void
  className?: string
  /** Shown as an empty first choice when set. */
  placeholder?: string
  ariaLabel?: string
}) {
  const groups: Array<{ label: string; items: ExpenseAccountOption[] }> = []
  for (const o of options) {
    const last = groups[groups.length - 1]
    if (last && last.label === o.group) last.items.push(o)
    else groups.push({ label: o.group, items: [o] })
  }
  // A code no longer in the list (archived account) still shows.
  const missing = value && !options.some((o) => o.code === value)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={className} aria-label={ariaLabel}>
      {placeholder != null ? <option value="">{placeholder}</option> : null}
      {missing ? <option value={value}>{value}</option> : null}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.items.map((o) => (
            <option key={`${g.label}-${o.code}`} value={o.code}>
              {o.code} {o.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
