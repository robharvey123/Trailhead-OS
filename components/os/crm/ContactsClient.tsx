'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import type { Contact, ContactStatus } from '@/lib/types'
import { relativeAgo } from '@/lib/crm/activity'
import { compareLastTouched, type LastTouchedMap } from '@/lib/crm/last-touched'
import { apiFetch } from '@/lib/api-fetch'
import { visibleColumns, type ColumnMeta } from '@/lib/crm/table-columns'
import ColumnPicker from '@/components/os/crm/table/ColumnPicker'
import { EditableSelect, EditableText } from '@/components/os/crm/table/InlineEdit'
import { useColumnPrefs } from '@/components/os/crm/table/useColumnPrefs'

type Named = { id: string; name: string }

const STATUS_TABS: Array<{ value: ContactStatus; label: string }> = [
  { value: 'lead', label: 'Lead' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'archived', label: 'Archived' },
]

const STATUS_LABEL: Record<string, string> = {
  lead: 'Lead', active: 'Active', inactive: 'Inactive', archived: 'Archived',
}
// map contact status -> .thmock status-badge class
const STATUS_CLASS: Record<string, string> = {
  lead: 'status-prospect', active: 'status-active', inactive: 'status-inactive', archived: 'status-archived',
}

const COLUMNS: ColumnMeta[] = [
  { id: 'name', label: 'Contact', defaultVisible: true, locked: true },
  { id: 'account', label: 'Account', defaultVisible: true },
  { id: 'role', label: 'Role', defaultVisible: true },
  { id: 'email', label: 'Email', defaultVisible: true },
  { id: 'phone', label: 'Phone', defaultVisible: true },
  { id: 'channel', label: 'Channel', defaultVisible: true },
  { id: 'status', label: 'Status', defaultVisible: true },
  { id: 'touched', label: 'Last touched', defaultVisible: true },
  { id: 'tags', label: 'Tags', defaultVisible: true },
  { id: 'company', label: 'Company', defaultVisible: false },
  { id: 'city', label: 'City', defaultVisible: false },
  { id: 'postcode', label: 'Postcode', defaultVisible: false },
  { id: 'website', label: 'Website', defaultVisible: false },
  { id: 'linkedin', label: 'LinkedIn', defaultVisible: false },
  { id: 'created', label: 'Added', defaultVisible: false },
]

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type EditableField = 'account_id' | 'role' | 'email' | 'phone' | 'channel' | 'status' | 'tags' | 'company' | 'city' | 'postcode' | 'website' | 'linkedin_url'

function websiteHref(url: string) {
  return url.startsWith('http') ? url : `https://${url}`
}

interface ContactsClientProps {
  contacts: Contact[]
  accounts: Named[]
  channels: string[]
  /** Contact id to ISO time of its newest touch (email, message, call, meeting, note). */
  lastTouched?: LastTouchedMap
  /** This user's saved column choice, read from their auth metadata on the server. */
  initialColumns?: Record<string, unknown> | null
}

type SortKey = 'touched' | 'name' | 'created'

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'touched', label: 'Last touched' },
  { value: 'name', label: 'Name A to Z' },
  { value: 'created', label: 'Recently added' },
]

export default function ContactsClient({ contacts: initialContacts, accounts, channels: initialChannels, lastTouched = {}, initialColumns }: ContactsClientProps) {
  const router = useRouter()
  const [contacts, setContacts] = useState(initialContacts)
  const [error, setError] = useState('')
  const { visibility, setColumn, reset, saveError } = useColumnPrefs('contacts', COLUMNS, initialColumns)
  const columns = visibleColumns(COLUMNS, visibility)

  // A server refresh (router.refresh) hands down new rows; take them.
  useEffect(() => { setContacts(initialContacts) }, [initialContacts])

  const channels = useMemo(
    () => Array.from(new Set([...initialChannels, ...contacts.map((c) => c.channel).filter((c): c is string => Boolean(c))])).sort(),
    [initialChannels, contacts],
  )

  /** Optimistic single-field save. Reverts the row and shows the error if the server refuses. */
  async function save(contact: Contact, field: EditableField, value: string | string[] | null) {
    const before = contact
    const optimistic = { ...contact, [field]: value } as Contact
    setContacts((rows) => rows.map((r) => (r.id === contact.id ? optimistic : r)))
    setError('')
    try {
      const res = await apiFetch<{ contact: Contact }>(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      })
      setContacts((rows) => rows.map((r) => (r.id === contact.id ? { ...r, ...res.contact } : r)))
    } catch (err) {
      setContacts((rows) => rows.map((r) => (r.id === contact.id ? before : r)))
      setError(`${contact.name}: ${err instanceof Error ? err.message : 'save failed'}`)
      throw err
    }
  }
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [accountId, setAccountId] = useState('')
  const [channel, setChannel] = useState('')
  const [sort, setSort] = useState<SortKey>('touched')

  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = contacts.filter((c) => {
      if (status && c.status !== status) return false
      if (accountId && c.account_id !== accountId) return false
      if (channel && c.channel !== channel) return false
      if (q) {
        const hay = `${c.name} ${c.email ?? ''} ${c.company ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    if (sort === 'touched') rows.sort((a, b) => compareLastTouched(a, b, lastTouched))
    else if (sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name))
    else rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    return rows
  }, [contacts, search, status, accountId, channel, sort, lastTouched])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of contacts) counts[c.status] = (counts[c.status] ?? 0) + 1
    return counts
  }, [contacts])

  function renderCell(id: string, c: Contact) {
    switch (id) {
      case 'name':
        return (
          <>
            <div className="td-name truncate">{c.name}</div>
            {c.company ? <div className="td-sub truncate">{c.company}</div> : null}
          </>
        )
      case 'account':
        return (
          <EditableSelect
            label="Account"
            value={c.account_id ?? ''}
            options={[{ value: '', label: 'Unlinked' }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]}
            onSave={(v) => save(c, 'account_id', v || null)}
          >
            {c.account_id
              ? <span className="td-num inline-block max-w-[180px] truncate rounded-[var(--radius-control)] px-1 py-0.5">{accountName.get(c.account_id) ?? '—'}</span>
              : <span className="meta-chip bg-[var(--amber-dim)]! text-[var(--amber-strong)]!">unlinked</span>}
          </EditableSelect>
        )
      case 'role':
        return <span className="td-num"><EditableText label="Role" value={c.role} onSave={(v) => save(c, 'role', v)} /></span>
      case 'email':
        return (
          <span className="website-link block max-w-[240px]">
            <EditableText
              label="Email"
              type="email"
              inputMode="email"
              value={c.email}
              onSave={(v) => save(c, 'email', v)}
              validate={(v) => (v && !EMAIL_RE.test(v) ? 'Not a valid email' : null)}
              action={{ href: `mailto:${c.email}`, label: `Email ${c.name}`, icon: '✉' }}
            />
          </span>
        )
      case 'phone':
        return (
          <span className="td-num block whitespace-nowrap">
            <EditableText
              label="Phone"
              type="tel"
              inputMode="tel"
              value={c.phone}
              onSave={(v) => save(c, 'phone', v)}
              action={{ href: `tel:${(c.phone ?? '').replace(/\s+/g, '')}`, label: `Call ${c.name}`, icon: '☎' }}
            />
          </span>
        )
      case 'channel':
        return (
          <EditableText
            label="Channel"
            list="contact-channels"
            value={c.channel}
            onSave={(v) => save(c, 'channel', v)}
            display={c.channel ? <span className="channel-tag">{c.channel}</span> : undefined}
          />
        )
      case 'status':
        return (
          <EditableSelect
            label="Status"
            value={c.status}
            options={STATUS_TABS}
            onSave={(v) => save(c, 'status', v)}
          >
            <span className={`status-badge ${STATUS_CLASS[c.status] ?? 'status-on_hold'}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
          </EditableSelect>
        )
      case 'touched':
        return (
          <span className="td-num whitespace-nowrap" title={lastTouched[c.id] ? new Date(lastTouched[c.id]).toLocaleString('en-GB') : undefined}>
            {relativeAgo(lastTouched[c.id]) ?? 'Never'}
          </span>
        )
      case 'tags':
        return (
          <EditableText
            label="Tags"
            placeholder="comma, separated"
            value={(c.tags ?? []).join(', ')}
            onSave={(v) => save(c, 'tags', (v ?? '').split(',').map((t) => t.trim()).filter(Boolean))}
            display={(c.tags ?? []).length ? (
              <span className="flex flex-wrap gap-1">
                {(c.tags ?? []).map((t) => (<span key={t} className="channel-tag">{t}</span>))}
              </span>
            ) : undefined}
          />
        )
      case 'company':
        return <span className="td-num"><EditableText label="Company" value={c.company} onSave={(v) => save(c, 'company', v)} /></span>
      case 'city':
        return <span className="td-num"><EditableText label="City" value={c.city} onSave={(v) => save(c, 'city', v)} /></span>
      case 'postcode':
        return <span className="td-num whitespace-nowrap"><EditableText label="Postcode" value={c.postcode} onSave={(v) => save(c, 'postcode', v ? v.toUpperCase() : v)} /></span>
      case 'website':
        return (
          <span className="website-link block max-w-[200px]">
            <EditableText
              label="Website"
              type="url"
              inputMode="url"
              value={c.website}
              onSave={(v) => save(c, 'website', v)}
              display={c.website ? c.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : undefined}
              action={{ href: websiteHref(c.website ?? ''), label: 'Open website', icon: '↗', external: true }}
            />
          </span>
        )
      case 'linkedin':
        return (
          <span className="website-link block max-w-[200px]">
            <EditableText
              label="LinkedIn"
              type="url"
              inputMode="url"
              value={c.linkedin_url ?? null}
              onSave={(v) => save(c, 'linkedin_url', v)}
              display={c.linkedin_url ? c.linkedin_url.replace(/^https?:\/\/(www\.)?linkedin\.com/, '').replace(/\/$/, '') : undefined}
              action={{ href: websiteHref(c.linkedin_url ?? ''), label: 'Open LinkedIn', icon: '↗', external: true }}
            />
          </span>
        )
      case 'created':
        return <span className="td-num whitespace-nowrap">{new Date(c.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })}</span>
      default:
        return null
    }
  }

  return (
    <>
      <PageHeader
        back={{ href: '/crm/accounts', label: 'Accounts' }}
        title="Contacts"
        count={<>{contacts.length} contacts</>}
        actions={
          <>
            <ColumnPicker columns={COLUMNS} visibility={visibility} onChange={setColumn} onReset={reset} saveError={saveError} />
            <Link className="btn btn-ghost btn-sm" href="/crm/link">⚲ Linking backlog</Link>
            <Link className="btn btn-ghost btn-sm" href="/crm/contacts/import">↑ Import</Link>
            <Link className="btn btn-primary btn-sm" href="/crm/contacts/new">+ Add contact</Link>
          </>
        }
      />
      <div className="panel overflow-hidden">
        <div className="stats-bar">
          {STATUS_TABS.map((t) => (
            <button
              key={t.value}
              className={`stat-item cursor-pointer text-left ${status === t.value ? 'bg-[var(--surface-2)]' : ''}`}
              onClick={() => setStatus(status === t.value ? '' : t.value)}
            >
              <div className="stat-label">{t.label}</div>
              <div className="stat-value">{statusCounts[t.value] ?? 0}</div>
            </button>
          ))}
        </div>

        <div className="filterbar">
          <div className="search-wrap">
            <span className="search-icon">⌕</span>
            <input className="search-input" placeholder="Search contacts..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="filter-select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">All accounts</option>
            {accounts.map((a) => (<option key={a.id} value={a.id}>{a.name}</option>))}
          </select>
          <select className="filter-select" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">All channels</option>
            {channels.map((c) => (<option key={c} value={c}>{c}</option>))}
          </select>
          <select className="filter-select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUS_TABS.map((t) => (<option key={t.value} value={t.value}>{t.label}</option>))}
          </select>
          <select className="filter-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort contacts">
            {SORT_OPTIONS.map((o) => (<option key={o.value} value={o.value}>Sort: {o.label}</option>))}
          </select>
          {(search || status || accountId || channel) ? (
            <button className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setStatus(''); setAccountId(''); setChannel('') }}>Clear</button>
          ) : null}
        </div>

        {error ? <p className="px-6 py-2 text-xs text-[var(--red-strong)]">{error}</p> : null}

        <datalist id="contact-channels">
          {channels.map((c) => (<option key={c} value={c} />))}
        </datalist>

        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col.id} className={col.id === 'name' ? 'sticky-col' : undefined}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={columns.length} className="empty">No contacts match this view.</td></tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.id} className="cursor-pointer" onClick={() => router.push(`/crm/contacts/${c.id}`)}>
                    {columns.map((col) => (
                      <td key={col.id} className={col.id === 'name' ? 'sticky-col max-w-[150px] sm:max-w-[220px]' : undefined}>
                        {renderCell(col.id, c)}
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
