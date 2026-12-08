'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { formatMoney } from '@/lib/money'
import type { ServicePackage, ServicePackageCategory } from '@/lib/types'

const CATEGORIES: Array<[ServicePackageCategory, string]> = [
  ['seo', 'SEO'],
  ['hosting', 'Hosting'],
  ['maintenance', 'Maintenance'],
  ['other', 'Other'],
]

type Draft = { name: string; category: ServicePackageCategory; description: string; monthly_price: string }

const EMPTY: Draft = { name: '', category: 'seo', description: '', monthly_price: '' }

/**
 * The monthly package catalogue. Packages are picked onto quotes as monthly
 * lines; editing a price here never changes a quote or retainer already made.
 */
export default function PackagesClient({ packages }: { packages: ServicePackage[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function start(pkg: ServicePackage | null) {
    setError(null)
    setEditing(pkg ? pkg.id : 'new')
    setDraft(
      pkg
        ? { name: pkg.name, category: pkg.category, description: pkg.description ?? '', monthly_price: String(pkg.monthly_price) }
        : EMPTY
    )
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const body = JSON.stringify({ ...draft, monthly_price: Number(draft.monthly_price) || 0, description: draft.description || null })
      if (editing === 'new') await apiFetch('/api/service-packages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      else await apiFetch(`/api/service-packages/${editing}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body })
      setEditing(null)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the package.')
    } finally {
      setBusy(false)
    }
  }

  async function setActive(pkg: ServicePackage, active: boolean) {
    setBusy(true)
    try {
      await apiFetch(`/api/service-packages/${pkg.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }) })
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  const form = (
    <div className="space-y-2 rounded-card border border-[color:var(--accent)]/40 bg-[var(--surface-2)] p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_140px_120px]">
        <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Package name" aria-label="Package name" className="os-input" />
        <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as ServicePackageCategory })} aria-label="Category" className="os-select">
          {CATEGORIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="number"
          min="0"
          step="0.01"
          value={draft.monthly_price}
          onChange={(e) => setDraft({ ...draft, monthly_price: e.target.value })}
          placeholder="£ a month"
          aria-label="Monthly price in GBP"
          className="os-input text-right tabular-nums"
        />
      </div>
      <textarea
        value={draft.description}
        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        rows={2}
        maxLength={1000}
        placeholder="Client description: what is included each month"
        aria-label="Client description"
        className="os-textarea w-full text-sm"
      />
      {error ? <p className="text-sm text-[color:var(--red-strong)]">{error}</p> : null}
      <div className="flex gap-2">
        <button type="button" disabled={busy || !draft.name.trim()} onClick={save} className="btn btn-primary btn-sm">
          {busy ? 'Saving' : 'Save package'}
        </button>
        <button type="button" onClick={() => setEditing(null)} className="btn btn-ghost btn-sm">
          Cancel
        </button>
      </div>
    </div>
  )

  return (
    <section className="os-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[color:var(--text)]">Packages</h2>
          <p className="text-sm text-[color:var(--text-3)]">Monthly services you can add to a quote. Prices here are the starting point; each quote keeps its own.</p>
        </div>
        {editing === null ? (
          <button type="button" onClick={() => start(null)} className="btn btn-ghost btn-sm">
            + New package
          </button>
        ) : null}
      </div>
      <div className="mt-4 space-y-2">
        {editing === 'new' ? form : null}
        {packages.length === 0 && editing !== 'new' ? (
          <p className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-6 text-center text-sm text-[color:var(--text-3)]">
            No packages yet. Run the retainers migration, then add SEO, hosting and maintenance here.
          </p>
        ) : null}
        {packages.map((pkg) =>
          editing === pkg.id ? (
            <div key={pkg.id}>{form}</div>
          ) : (
            <div key={pkg.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--border)] px-4 py-3 ${pkg.active ? '' : 'opacity-60'}`}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-[color:var(--text)]">
                  {pkg.name}
                  <span className="ml-2 rounded-pill bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--text-2)]">
                    {CATEGORIES.find(([v]) => v === pkg.category)?.[1]}
                  </span>
                  {!pkg.active ? <span className="ml-2 text-xs text-[color:var(--text-3)]">Retired</span> : null}
                </p>
                {pkg.description ? <p className="truncate text-xs text-[color:var(--text-3)]">{pkg.description}</p> : null}
              </div>
              <div className="flex items-center gap-3">
                <span className={`text-sm font-semibold tabular-nums ${pkg.monthly_price > 0 ? 'text-[color:var(--text)]' : 'text-[color:var(--amber-strong)]'}`}>
                  {pkg.monthly_price > 0 ? `${formatMoney(pkg.monthly_price)} a month` : 'Set a price'}
                </span>
                <button type="button" onClick={() => start(pkg)} className="btn btn-ghost btn-sm">
                  Edit
                </button>
                <button type="button" disabled={busy} onClick={() => setActive(pkg, !pkg.active)} className="btn btn-ghost btn-sm">
                  {pkg.active ? 'Retire' : 'Restore'}
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </section>
  )
}
