'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import PageHeader from '@/components/ui/PageHeader'
import type { AccountStatus, SavedView, Tag } from '@/lib/types'
import type { AccountListItem } from '@/lib/db/accounts'
import { relativeAgo } from '@/lib/crm/activity'
import { compareLastTouched, type LastTouchedMap } from '@/lib/crm/last-touched'
import { visibleColumns, type ColumnMeta } from '@/lib/crm/table-columns'
import ColumnPicker from '@/components/os/crm/table/ColumnPicker'
import { EditableSelect, EditableText } from '@/components/os/crm/table/InlineEdit'
import { useColumnPrefs } from '@/components/os/crm/table/useColumnPrefs'

const STATUS_ORDER: AccountStatus[] = [
  'prospect',
  'contacted',
  'active',
  'listed',
  'declined',
  'on_hold',
]

const STATUS_LABEL: Record<string, string> = {
  prospect: 'Prospect',
  contacted: 'Contacted',
  active: 'Active',
  listed: 'Listed',
  declined: 'Declined',
  on_hold: 'On Hold',
  inactive: 'Inactive',
  archived: 'Archived',
}

const COLUMNS: ColumnMeta[] = [
  { id: 'name', label: 'Account', defaultVisible: true, locked: true },
  { id: 'channel', label: 'Channel', defaultVisible: true },
  { id: 'status', label: 'Status', defaultVisible: true },
  { id: 'terms', label: 'Terms', defaultVisible: true },
  { id: 'touched', label: 'Last touched', defaultVisible: true },
  { id: 'tags', label: 'Tags', defaultVisible: true },
  { id: 'website', label: 'Website', defaultVisible: true },
  { id: 'key_contact', label: 'Key contact', defaultVisible: true },
  { id: 'contacts', label: 'Contacts', defaultVisible: true },
  { id: 'industry', label: 'Industry', defaultVisible: false },
  { id: 'billing_email', label: 'Billing email', defaultVisible: false },
  { id: 'source', label: 'Source', defaultVisible: false },
  { id: 'city', label: 'City', defaultVisible: false },
  { id: 'postcode', label: 'Postcode', defaultVisible: false },
  { id: 'created', label: 'Added', defaultVisible: false },
]

const EDIT_STATUSES: AccountStatus[] = [...STATUS_ORDER, 'inactive', 'archived']
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type EditableField = 'channel' | 'status' | 'payment_terms_days' | 'website' | 'industry' | 'billing_email' | 'source' | 'city' | 'postcode'

interface AccountsClientProps {
  initialAccounts: AccountListItem[]
  allTags: Tag[]
  accountTags: Record<string, Tag[]>
  channels: string[]
  savedViews: SavedView[]
  defaultTermsDays?: number
  /** Account id to ISO time of the newest touch on the account or any of its contacts. */
  lastTouched?: LastTouchedMap
  /** This user's saved column choice, read from their auth metadata on the server. */
  initialColumns?: Record<string, unknown> | null
}

interface Filters {
  search: string
  channel: string
  status: string
  tag: string
  /** '' all · 'custom' has own payment terms · 'default' inherits the company default */
  terms: string
  /** '' last touched (default) · 'name' · 'created' · 'terms_asc' · 'terms_desc'. Saved with views like the filters */
  sort: string
}

const EMPTY_FILTERS: Filters = { search: '', channel: '', status: '', tag: '', terms: '', sort: '' }

export default function AccountsClient({
  initialAccounts,
  allTags,
  accountTags,
  channels,
  savedViews: initialViews,
  defaultTermsDays = 14,
  lastTouched = {},
  initialColumns,
}: AccountsClientProps) {
  const router = useRouter()
  const [accounts, setAccounts] = useState(initialAccounts)
  const { visibility, setColumn, reset, saveError } = useColumnPrefs('accounts', COLUMNS, initialColumns)
  const columns = visibleColumns(COLUMNS, visibility)

  // Bulk actions call router.refresh(); take the fresh rows when they arrive.
  useEffect(() => { setAccounts(initialAccounts) }, [initialAccounts])

  const channelOptions = useMemo(
    () => Array.from(new Set([...channels, ...accounts.map((a) => a.channel).filter((c): c is string => Boolean(c))])).sort(),
    [channels, accounts],
  )
  const [tagMap, setTagMap] = useState(accountTags)
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [views, setViews] = useState<SavedView[]>(initialViews)
  const [viewsOpen, setViewsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  /** Optimistic single-field save. Reverts the row and shows the error if the server refuses. */
  async function save(account: AccountListItem, field: EditableField, value: string | number | null) {
    const before = account
    setAccounts((rows) => rows.map((r) => (r.id === account.id ? ({ ...r, [field]: value } as AccountListItem) : r)))
    setError('')
    try {
      await apiFetch(`/api/accounts/${account.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      })
    } catch (err) {
      setAccounts((rows) => rows.map((r) => (r.id === account.id ? before : r)))
      setError(`${account.name}: ${err instanceof Error ? err.message : 'save failed'}`)
      throw err
    }
  }

  const setFilter = (key: keyof Filters, value: string) =>
    setFilters((f) => ({ ...f, [key]: value }))

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase()
    const rows = accounts.filter((a) => {
      if (filters.status && a.status !== filters.status) return false
      if (filters.channel && a.channel !== filters.channel) return false
      if (filters.tag && !(tagMap[a.id] ?? []).some((t) => t.id === filters.tag)) return false
      if (filters.terms === 'custom' && a.payment_terms_days == null) return false
      if (filters.terms === 'default' && a.payment_terms_days != null) return false
      if (q) {
        const hay = `${a.name} ${a.website ?? ''} ${a.channel ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    if (filters.sort === 'terms_asc' || filters.sort === 'terms_desc') {
      const dir = filters.sort === 'terms_asc' ? 1 : -1
      rows.sort((a, b) => ((a.payment_terms_days ?? defaultTermsDays) - (b.payment_terms_days ?? defaultTermsDays)) * dir || a.name.localeCompare(b.name))
    } else if (filters.sort === 'name') {
      rows.sort((a, b) => a.name.localeCompare(b.name))
    } else if (filters.sort === 'created') {
      rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    } else {
      rows.sort((a, b) => compareLastTouched(a, b, lastTouched))
    }
    return rows
  }, [accounts, filters, tagMap, defaultTermsDays, lastTouched])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const a of accounts) counts[a.status] = (counts[a.status] ?? 0) + 1
    return counts
  }, [accounts])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected((prev) =>
      prev.size === filtered.length ? new Set() : new Set(filtered.map((a) => a.id))
    )
  }

  async function bulk(action: 'tag' | 'status' | 'terms' | 'delete', payload?: Record<string, unknown>) {
    const ids = Array.from(selected)
    if (ids.length === 0) return
    if (action === 'delete' && !confirm(`Delete ${ids.length} account(s)? This cannot be undone.`))
      return
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/accounts/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action, ...payload }),
      })
      if (action === 'tag' && payload?.tag_id) {
        const tag = allTags.find((t) => t.id === payload.tag_id)
        if (tag) {
          setTagMap((prev) => {
            const next = { ...prev }
            for (const id of ids) {
              const existing = next[id] ?? []
              if (!existing.some((t) => t.id === tag.id)) next[id] = [...existing, tag]
            }
            return next
          })
        }
        setSelected(new Set())
        setBusy(false)
        return
      }
      // status/delete change the rows — refresh from server
      router.refresh()
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed')
    } finally {
      setBusy(false)
    }
  }

  function setBulkTerms() {
    const raw = prompt('Payment terms in days for the selected accounts (leave empty to clear back to the company default):')
    if (raw === null) return
    const trimmed = raw.trim()
    if (trimmed !== '' && (!/^\d+$/.test(trimmed) || Number(trimmed) > 365)) {
      setError('Payment terms must be a whole number of days between 0 and 365, or empty to clear.')
      return
    }
    void bulk('terms', { payment_terms_days: trimmed === '' ? null : Number(trimmed) })
  }

  function cycleTermsSort() {
    setFilters((f) => ({ ...f, sort: f.sort === 'terms_asc' ? 'terms_desc' : f.sort === 'terms_desc' ? '' : 'terms_asc' }))
  }

  function exportCsv() {
    const rows = (selected.size ? filtered.filter((a) => selected.has(a.id)) : filtered).map((a) => ({
      Name: a.name,
      Channel: a.channel ?? '',
      Status: STATUS_LABEL[a.status] ?? a.status,
      Terms: a.payment_terms_days != null ? `${a.payment_terms_days}d` : `${defaultTermsDays}d default`,
      Website: a.website ?? '',
      Contacts: a.contacts_count ?? 0,
      Tags: (tagMap[a.id] ?? []).map((t) => t.name).join('; '),
    }))
    const headers = Object.keys(rows[0] ?? { Name: '' })
    const csv = [
      headers.join(','),
      ...rows.map((r) =>
        headers.map((h) => `"${String((r as Record<string, unknown>)[h] ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'accounts.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function saveCurrentView() {
    const name = prompt('Name this view:')
    if (!name?.trim()) return
    try {
      const { view } = await apiFetch<{ view: SavedView }>('/api/saved-views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'accounts', name: name.trim(), filters }),
      })
      setViews((v) => [...v, view])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save view')
    }
  }

  function applyView(view: SavedView) {
    setFilters({ ...EMPTY_FILTERS, ...(view.filters as Partial<Filters>) })
    setViewsOpen(false)
  }

  async function togglePin(view: SavedView) {
    try {
      const { view: updated } = await apiFetch<{ view: SavedView }>(`/api/saved-views/${view.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_pinned: !view.is_pinned }),
      })
      setViews((vs) => vs.map((v) => (v.id === view.id ? updated : v)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pin view')
    }
  }

  async function removeView(view: SavedView) {
    try {
      await apiFetch(`/api/saved-views/${view.id}`, { method: 'DELETE' })
      setViews((vs) => vs.filter((v) => v.id !== view.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete view')
    }
  }

  const allChecked = filtered.length > 0 && selected.size === filtered.length

  function renderCell(id: string, a: AccountListItem) {
    switch (id) {
      case 'name':
        return (
          <>
            <div className="td-name truncate">{a.name}</div>
            {a.city || a.postcode ? (
              <div className="td-sub truncate">{[a.city, a.postcode].filter(Boolean).join(' ')}</div>
            ) : null}
          </>
        )
      case 'channel':
        return (
          <EditableText
            label="Channel"
            list="account-channels"
            value={a.channel}
            onSave={(v) => save(a, 'channel', v)}
            display={a.channel ? <span className="channel-tag">{a.channel}</span> : undefined}
          />
        )
      case 'status':
        return (
          <EditableSelect
            label="Status"
            value={a.status}
            options={EDIT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s }))}
            onSave={(v) => save(a, 'status', v)}
          >
            <span className={`status-badge status-${a.status}`}>{STATUS_LABEL[a.status] ?? a.status}</span>
          </EditableSelect>
        )
      case 'terms':
        return (
          <span className="td-num whitespace-nowrap">
            <EditableText
              label="Payment terms in days"
              type="number"
              inputMode="numeric"
              placeholder={`${defaultTermsDays} (default)`}
              value={a.payment_terms_days != null ? String(a.payment_terms_days) : ''}
              display={a.payment_terms_days != null ? `${a.payment_terms_days}d` : `${defaultTermsDays}d default`}
              validate={(v) => (v !== '' && (!/^\d+$/.test(v) || Number(v) > 365) ? 'Whole days, 0 to 365, or empty for default' : null)}
              onSave={(v) => save(a, 'payment_terms_days', v == null ? null : Number(v))}
            />
          </span>
        )
      case 'touched':
        return (
          <span className="td-num whitespace-nowrap" title={lastTouched[a.id] ? new Date(lastTouched[a.id]).toLocaleString('en-GB') : undefined}>
            {relativeAgo(lastTouched[a.id]) ?? 'Never'}
          </span>
        )
      case 'tags':
        return (
          <div className="flex flex-wrap gap-1">
            {(tagMap[a.id] ?? []).map((t) => (
              <span key={t.id} className={`tag-chip ${t.color}`}>{t.name}</span>
            ))}
          </div>
        )
      case 'website':
        return (
          <span className="website-link block max-w-[200px]">
            <EditableText
              label="Website"
              type="url"
              inputMode="url"
              value={a.website ?? null}
              onSave={(v) => save(a, 'website', v)}
              display={a.website ? a.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : undefined}
              action={{ href: a.website?.startsWith('http') ? a.website : `https://${a.website ?? ''}`, label: 'Open website', icon: '↗', external: true }}
            />
          </span>
        )
      case 'key_contact':
        return <span className="td-num">{a.contacts && a.contacts.length > 0 ? a.contacts[0].name : '—'}</span>
      case 'contacts':
        return a.contacts_count ?? 0
      case 'industry':
        return <span className="td-num"><EditableText label="Industry" value={a.industry ?? null} onSave={(v) => save(a, 'industry', v)} /></span>
      case 'billing_email':
        return (
          <span className="website-link block max-w-[240px]">
            <EditableText
              label="Billing email"
              type="email"
              inputMode="email"
              value={a.billing_email ?? null}
              onSave={(v) => save(a, 'billing_email', v)}
              validate={(v) => (v && !EMAIL_RE.test(v) ? 'Not a valid email' : null)}
              action={{ href: `mailto:${a.billing_email ?? ''}`, label: 'Email billing contact', icon: '✉' }}
            />
          </span>
        )
      case 'source':
        return <span className="td-num"><EditableText label="Source" value={a.source ?? null} onSave={(v) => save(a, 'source', v)} /></span>
      case 'city':
        return <span className="td-num"><EditableText label="City" value={a.city ?? null} onSave={(v) => save(a, 'city', v)} /></span>
      case 'postcode':
        return <span className="td-num whitespace-nowrap"><EditableText label="Postcode" value={a.postcode ?? null} onSave={(v) => save(a, 'postcode', v ? v.toUpperCase() : v)} /></span>
      case 'created':
        return <span className="td-num whitespace-nowrap">{new Date(a.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })}</span>
      default:
        return null
    }
  }

  return (
    <>
      <PageHeader
        title="CRM"
        count={<>{accounts.length} accounts</>}
        actions={
          <>
            <ColumnPicker columns={COLUMNS} visibility={visibility} onChange={setColumn} onReset={reset} saveError={saveError} />
            <div className="relative">
              <button className="btn btn-ghost btn-sm" onClick={() => setViewsOpen((o) => !o)}>
                ◷ Saved views
              </button>
              {viewsOpen ? (
                <div
                  className="panel absolute right-0 top-[calc(100%+6px)] z-50 w-[280px] p-2 shadow-[var(--shadow-lg)]!"
                >
                  {views.length === 0 ? (
                    <p className="field-label p-2">No saved views yet.</p>
                  ) : (
                    views.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center gap-1.5 px-2 py-1.5"
                      >
                        <button
                          className="td-name flex-1 cursor-pointer text-left text-xs text-[var(--text)]"
                          onClick={() => applyView(v)}
                        >
                          {v.is_pinned ? '📌 ' : ''}
                          {v.name}
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => togglePin(v)}>
                          {v.is_pinned ? 'Unpin' : 'Pin'}
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={() => removeView(v)}>
                          ✕
                        </button>
                      </div>
                    ))
                  )}
                  <button className="btn btn-ghost btn-sm mt-1.5 w-full" onClick={saveCurrentView}>
                    + Save current view
                  </button>
                </div>
              ) : null}
            </div>
            <Link className="btn btn-primary btn-sm" href="/crm/accounts/new">
              + Add account
            </Link>
          </>
        }
      />
      <div className="panel overflow-hidden">
        {/* stats */}
        <div className="stats-bar">
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              className={`stat-item cursor-pointer text-left ${filters.status === s ? 'bg-[var(--surface-2)]' : ''}`}
              onClick={() => setFilter('status', filters.status === s ? '' : s)}
            >
              <div className="stat-label">{STATUS_LABEL[s]}</div>
              <div className="stat-value">{statusCounts[s] ?? 0}</div>
            </button>
          ))}
        </div>

        {/* filter bar */}
        <div className="filterbar">
          <div className="search-wrap">
            <span className="search-icon">⌕</span>
            <input
              className="search-input"
              placeholder="Search accounts..."
              value={filters.search}
              onChange={(e) => setFilter('search', e.target.value)}
            />
          </div>
          <select className="filter-select" value={filters.channel} onChange={(e) => setFilter('channel', e.target.value)}>
            <option value="">All channels</option>
            {channels.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select className="filter-select" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All statuses</option>
            {STATUS_ORDER.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </select>
          <select className="filter-select" value={filters.tag} onChange={(e) => setFilter('tag', e.target.value)}>
            <option value="">All tags</option>
            {allTags.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <select className="filter-select" value={filters.terms} onChange={(e) => setFilter('terms', e.target.value)}>
            <option value="">All terms</option>
            <option value="custom">Own terms</option>
            <option value="default">Inheriting default</option>
          </select>
          <select
            className="filter-select"
            value={filters.sort === 'terms_asc' || filters.sort === 'terms_desc' ? 'terms' : filters.sort}
            onChange={(e) => setFilter('sort', e.target.value === 'terms' ? 'terms_asc' : e.target.value)}
            aria-label="Sort accounts"
          >
            <option value="">Sort: Last touched</option>
            <option value="name">Sort: Name A to Z</option>
            <option value="created">Sort: Recently added</option>
            <option value="terms">Sort: Payment terms</option>
          </select>
          {(filters.search || filters.channel || filters.status || filters.tag || filters.terms || filters.sort) ? (
            <button className="btn btn-ghost btn-sm" onClick={() => setFilters(EMPTY_FILTERS)}>Clear</button>
          ) : null}
        </div>

        {/* bulk action bar */}
        {selected.size > 0 ? (
          <div className="bulkbar">
            <span className="bulk-count">{selected.size} selected</span>
            <select
              className="filter-select"
              defaultValue=""
              onChange={(e) => { if (e.target.value) { bulk('tag', { tag_id: e.target.value }); e.target.value = '' } }}
            >
              <option value="">Tag…</option>
              {allTags.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
            </select>
            <select
              className="filter-select"
              defaultValue=""
              onChange={(e) => { if (e.target.value) { bulk('status', { status: e.target.value }); e.target.value = '' } }}
            >
              <option value="">Change status…</option>
              {STATUS_ORDER.map((s) => (<option key={s} value={s}>{STATUS_LABEL[s]}</option>))}
            </select>
            <button className="btn btn-ghost btn-sm" onClick={setBulkTerms} disabled={busy}>Set payment terms</button>
            <button className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={busy}>Export CSV</button>
            <button className="btn btn-danger btn-sm" onClick={() => bulk('delete')} disabled={busy}>Delete</button>
            <button className="btn btn-ghost btn-sm ml-auto" onClick={() => setSelected(new Set())}>Clear selection</button>
          </div>
        ) : null}

        {error ? <p className="px-6 py-2 text-xs text-[var(--red-strong)]">{error}</p> : null}

        <datalist id="account-channels">
          {channelOptions.map((c) => (<option key={c} value={c} />))}
        </datalist>

        {/* table */}
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th className="sticky-col w-12 min-w-12 max-w-12 px-3!">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="Select all" />
                </th>
                {columns.map((col) => (
                  <th key={col.id} className={col.id === 'name' ? 'sticky-col left-12!' : col.id === 'contacts' ? 'text-right!' : undefined}>
                    {col.id === 'terms' ? (
                      <button
                        type="button"
                        onClick={cycleTermsSort}
                        title="Payment terms, click to sort"
                        className="cursor-pointer uppercase"
                      >
                        Terms{filters.sort === 'terms_asc' ? ' ▲' : filters.sort === 'terms_desc' ? ' ▼' : ''}
                      </button>
                    ) : col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={columns.length + 1} className="empty">No accounts match this view.</td></tr>
              ) : (
                filtered.map((a) => (
                  <tr key={a.id} className={selected.has(a.id) ? 'selected' : ''}>
                    <td className="sticky-col w-12 min-w-12 max-w-12 px-3!" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggle(a.id)} aria-label={`Select ${a.name}`} />
                    </td>
                    {columns.map((col) => (
                      <td
                        key={col.id}
                        className={col.id === 'name' ? 'sticky-col left-12! max-w-[150px] sm:max-w-[220px] cursor-pointer' : col.id === 'contacts' ? 'td-num text-right' : undefined}
                        onClick={col.id === 'name' ? () => router.push(`/crm/accounts/${a.id}`) : undefined}
                      >
                        {renderCell(col.id, a)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
