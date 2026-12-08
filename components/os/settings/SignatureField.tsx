'use client'

import { useState } from 'react'

/** The HTML signature with a live preview beside it. */
export default function SignatureField({ initial }: { initial: string }) {
  const [sig, setSig] = useState(initial)
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <label className="block text-sm">
        <span className="field-label block">HTML</span>
        <textarea
          name="email_signature"
          defaultValue={initial}
          onChange={(e) => setSig(e.target.value)}
          rows={7}
          placeholder={'<strong>Your name</strong><br>Trailhead Holdings Ltd'}
          className="os-textarea mt-1.5 w-full font-mono! text-xs"
        />
      </label>
      <div className="text-sm">
        <p className="field-label">Preview</p>
        <div className="mt-1.5 min-h-[9.5rem] rounded-control border border-dashed border-[color:var(--border-light)] bg-[var(--surface)] p-4">
          {sig.trim() ? (
            <div className="text-sm text-[color:var(--text)]" dangerouslySetInnerHTML={{ __html: sig }} />
          ) : (
            <p className="text-xs text-[color:var(--text-3)]">No signature yet.</p>
          )}
        </div>
      </div>
    </div>
  )
}
