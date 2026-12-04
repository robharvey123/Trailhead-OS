'use client'

import { useState } from 'react'

/** A bank detail with a one-tap copy button, for the client invoice page. */
export default function CopyValue({ label, value, emphasise = false }: { label: string; value: string; emphasise?: boolean }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value.replace(/\s+/g, label === 'Reference' ? ' ' : ''))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard blocked: the value is still on screen to copy by hand.
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 border-t border-[color:var(--border)] py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="text-xs text-[color:var(--text-3)]">{label}</p>
        <p className={`mt-0.5 break-all font-mono text-sm ${emphasise ? 'font-semibold text-[color:var(--text)]' : 'text-[color:var(--text)]'}`}>{value}</p>
      </div>
      <button
        type="button"
        onClick={() => void copy()}
        className="shrink-0 rounded-pill border border-[color:var(--border)] px-3 py-1 text-xs font-medium text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--accent-strong)]"
        aria-label={`Copy ${label.toLowerCase()}`}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
