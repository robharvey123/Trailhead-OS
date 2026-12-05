'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

interface Options {
  clients: Array<{ id: string; name: string }>
  engagements: Array<{ id: string; name: string; client: string | null }>
  projects: Array<{ id: string; name: string; engagement: string | null; client: string | null }>
}

let cached: Promise<Options> | null = null
function loadOptions(): Promise<Options> {
  if (!cached) {
    cached = fetch('/api/books/tags')
      .then((r) => (r.ok ? (r.json() as Promise<Options>) : Promise.reject(new Error('Could not load'))))
      .catch((err) => {
        cached = null
        throw err
      })
  }
  return cached
}

/** Tags the invoice, expense, bill or bank line behind a ledger row to a client, engagement or project. */
export default function TagPicker({
  kind,
  id,
  current,
}: {
  kind: 'invoice' | 'expense' | 'bill' | 'bank'
  id: string
  current: { client?: string; engagement?: string; project?: string }
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<Options | null>(null)
  const [client, setClient] = useState(current.client ?? '')
  const [engagement, setEngagement] = useState(current.engagement ?? '')
  const [project, setProject] = useState(current.project ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return (
      <button
        type="button"
        className="text-xs text-[color:var(--text-3)] hover:text-[color:var(--accent-strong)]"
        onClick={async () => {
          setOpen(true)
          try {
            setOptions(await loadOptions())
          } catch {
            setError('Could not load clients and engagements')
          }
        }}
      >
        Tag
      </button>
    )
  }

  const engagements = options?.engagements.filter((e) => !client || e.client === client) ?? []
  const projects = options?.projects.filter((p) => (!engagement || p.engagement === engagement) && (!client || !p.client || p.client === client)) ?? []
  return (
    <div className="flex flex-wrap items-center gap-1">
      {!options && !error ? <span className="text-xs text-[color:var(--text-3)]">Loading</span> : null}
      {options ? (
        <>
          <select className="os-input max-w-40 text-xs" value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client">
            <option value="">No client</option>
            {options.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select className="os-input max-w-40 text-xs" value={engagement} onChange={(e) => setEngagement(e.target.value)} aria-label="Engagement">
            <option value="">No engagement</option>
            {engagements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          {kind !== 'invoice' ? (
            <select className="os-input max-w-40 text-xs" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className="btn btn-primary px-2 py-1 text-xs"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              const body: Record<string, string | null> = { account_id: client || null, engagement_id: engagement || null }
              if (kind !== 'invoice') body.project_id = project || null
              const res = await fetch('/api/books/tags', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind, id, ...body }),
              })
              const data = (await res.json().catch(() => ({}))) as { error?: string }
              setBusy(false)
              if (!res.ok) return setError(data.error ?? 'Could not save')
              setOpen(false)
              router.refresh()
            }}
          >
            Save
          </button>
        </>
      ) : null}
      <button type="button" className="text-xs text-[color:var(--text-3)]" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
    </div>
  )
}
