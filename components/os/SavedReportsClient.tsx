'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { savedHref, type SavedReport } from '@/lib/books/reports/saved'

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; id?: string }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as { error?: string; id?: string }
  return { ok: res.ok, error: data.error, id: data.id }
}

/** Saves the report on screen, or updates the saved report it was opened from. */
export function SaveReportButton({
  reportKey,
  params,
  saved,
  defaultName,
}: {
  reportKey: string
  params: Record<string, string>
  saved: Pick<SavedReport, 'id' | 'name' | 'pinned'> | null
  defaultName: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(saved?.name ?? defaultName)
  const [pinned, setPinned] = useState(saved?.pinned ?? false)
  const [rolling, setRolling] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const payload = () => ({ ...params, ...(rolling ? { rolling: '1' } : {}) })

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        {saved ? 'Saved report' : 'Save report'}
      </button>
    )
  }
  return (
    <form
      className="os-card flex w-full flex-wrap items-end gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        const r = await send('/api/books/saved-reports', 'POST', { name, report_key: reportKey, params: payload(), pinned })
        setBusy(false)
        if (!r.ok || !r.id) return setError(r.error ?? 'Could not save')
        router.push(savedHref({ id: r.id, reportKey: reportKey as SavedReport['reportKey'], params: payload() }))
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Name</span>
        <input className="os-input w-72" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={rolling} onChange={(e) => setRolling(e.target.checked)} />
        Always the current period
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        Pin to Books overview
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {saved ? 'Save as new' : 'Save'}
      </button>
      {saved ? (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            const r = await send(`/api/books/saved-reports/${saved.id}`, 'PATCH', { name, params: payload(), pinned })
            setBusy(false)
            if (!r.ok) return setError(r.error ?? 'Could not update')
            setDone('Updated')
            router.refresh()
          }}
        >
          Update “{saved.name}”
        </button>
      ) : null}
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Close
      </button>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
      {done ? <p className="w-full text-sm text-[color:var(--text-2)]">{done}</p> : null}
    </form>
  )
}

/** The saved reports list, with pin and delete. */
export function SavedReportsList({ reports, titles }: { reports: SavedReport[]; titles: Record<string, string> }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="os-card overflow-x-auto p-0">
      <table className="data-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Report</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {reports.map((r) => (
            <tr key={r.id}>
              <td>
                <Link href={savedHref(r)} className="font-medium hover:text-[color:var(--accent-strong)]">
                  {r.name}
                </Link>
                {r.pinned ? <span className="ml-2 text-xs text-[color:var(--text-3)]">Pinned</span> : null}
              </td>
              <td className="text-sm text-[color:var(--text-2)]">{titles[r.reportKey] ?? r.reportKey}</td>
              <td className="whitespace-nowrap text-right">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy === r.id}
                  onClick={async () => {
                    setBusy(r.id)
                    const res = await send(`/api/books/saved-reports/${r.id}`, 'PATCH', { pinned: !r.pinned })
                    setBusy(null)
                    if (!res.ok) return setError(res.error ?? 'Could not change')
                    router.refresh()
                  }}
                >
                  {r.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy === r.id}
                  onClick={async () => {
                    setBusy(r.id)
                    const res = await send(`/api/books/saved-reports/${r.id}`, 'DELETE')
                    setBusy(null)
                    if (!res.ok) return setError(res.error ?? 'Could not delete')
                    router.refresh()
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error ? <p className="p-4 text-sm text-[var(--red-strong)]">{error}</p> : null}
    </div>
  )
}
