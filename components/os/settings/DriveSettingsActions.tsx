'use client'

import { useState } from 'react'

type Result = { text: string; tone: 'ok' | 'error' }

/** Settings > Integrations > Google Drive: build all folders, move older uploads. */
export default function DriveSettingsActions({ ready, legacyCount }: { ready: boolean; legacyCount: number }) {
  const [busy, setBusy] = useState<'sync' | 'move' | null>(null)
  const [result, setResult] = useState<Result | null>(null)

  async function run(kind: 'sync' | 'move') {
    setBusy(kind)
    setResult(null)
    try {
      const res = await fetch(kind === 'sync' ? '/api/drive/sync' : '/api/drive/move-uploads', { method: 'POST' })
      const b = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(b.error || 'Something went wrong')
      const more = b.remaining > 0 ? ` ${b.remaining} left, press again to carry on.` : ''
      const failed = b.failed ? ` ${b.failed} failed, see the logs.` : ''
      setResult({
        tone: b.failed ? 'error' : 'ok',
        text: kind === 'sync' ? `Folders ready for ${b.done} of ${b.total} engagements and projects.${failed}${more}` : `Moved ${b.moved} of ${b.total} files to Drive.${failed}${more}`,
      })
    } catch (err) {
      setResult({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm" disabled={!ready || !!busy} onClick={() => void run('sync')}>
          {busy === 'sync' ? 'Creating folders…' : 'Create folders for all records'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!ready || !!busy || legacyCount === 0} onClick={() => void run('move')}>
          {busy === 'move' ? 'Moving…' : legacyCount ? `Move ${legacyCount} older upload${legacyCount === 1 ? '' : 's'} to Drive` : 'No older uploads to move'}
        </button>
      </div>
      {result ? (
        <p className={`text-xs ${result.tone === 'ok' ? 'text-[color:var(--text-2)]' : 'text-[color:var(--red,#b42318)]'}`}>{result.text}</p>
      ) : null}
    </div>
  )
}
