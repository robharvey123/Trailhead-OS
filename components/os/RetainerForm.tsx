'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import EntityCombobox from '@/components/os/EntityCombobox'
import PageHeader from '@/components/ui/PageHeader'
import { apiFetch } from '@/lib/api-fetch'
import { formatMoney } from '@/lib/money'
import { calculateTotals, type Account, type Contact, type Retainer, type RetainerLine, type ServicePackage, type Workstream } from '@/lib/types'

type Picked = { id: string; label: string } | null

type LineDraft = { key: string; package_id: string | null; description: string; qty: number; unit_price: number }

function newKey() {
  return crypto.randomUUID()
}

/** Create or edit a retainer: who, what each month, when and how it is paid. */
export default function RetainerForm({
  accounts,
  contacts,
  workstreams,
  packages,
  initial,
  initialEngagement = null,
  initialProject = null,
}: {
  accounts: Pick<Account, 'id' | 'name'>[]
  contacts: Pick<Contact, 'id' | 'name' | 'company' | 'account_id'>[]
  workstreams: Pick<Workstream, 'id' | 'label'>[]
  packages: ServicePackage[]
  initial?: (Retainer & { lines: RetainerLine[] }) | null
  /** The linked engagement (or the one a "New retainer" link came from). */
  initialEngagement?: Picked
  initialProject?: Picked
}) {
  const router = useRouter()
  const today = new Date().toISOString().slice(0, 10)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [accountId, setAccountId] = useState(initial?.account_id ?? '')
  const [contactId, setContactId] = useState(initial?.contact_id ?? '')
  const [workstreamId, setWorkstreamId] = useState(initial?.workstream_id ?? '')
  const [engagement, setEngagement] = useState<Picked>(initialEngagement)
  const [project, setProject] = useState<Picked>(initialProject)
  const [method, setMethod] = useState<Retainer['collection_method']>(initial?.collection_method ?? 'direct_debit')
  const [billingDay, setBillingDay] = useState(initial?.billing_day ?? 1)
  const [startDate, setStartDate] = useState(initial?.start_date ?? today)
  const [endDate, setEndDate] = useState(initial?.end_date ?? '')
  const [vatRate, setVatRate] = useState(initial?.vat_rate ?? 0)
  const [terms, setTerms] = useState(initial?.payment_terms_days ?? 14)
  const [autoSend, setAutoSend] = useState(initial?.auto_send ?? true)
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [lines, setLines] = useState<LineDraft[]>(
    initial?.lines.length
      ? initial.lines.map((l) => ({ key: l.id, package_id: l.package_id, description: l.description, qty: l.qty, unit_price: l.unit_price }))
      : []
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const totals = calculateTotals(
    lines.map((l) => ({ id: l.key, description: l.description, qty: Number(l.qty) || 0, unit_price: Number(l.unit_price) || 0 })),
    Number(vatRate) || 0
  )
  const accountContacts = accountId ? contacts.filter((c) => c.account_id === accountId) : contacts

  function addPackage(id: string) {
    const pkg = packages.find((p) => p.id === id)
    if (!pkg) return
    setLines((current) => [...current, { key: newKey(), package_id: pkg.id, description: pkg.name, qty: 1, unit_price: pkg.monthly_price }])
    if (!title.trim()) setTitle(pkg.name)
  }

  async function save() {
    setBusy(true)
    setError(null)
    const body = {
      title,
      account_id: accountId || null,
      contact_id: contactId || null,
      workstream_id: workstreamId || null,
      // Sent only when set or changed, so saves still work before the link SQL is run.
      ...(engagement || initial?.engagement_id ? { engagement_id: engagement?.id ?? null } : {}),
      ...(project || initial?.project_id ? { project_id: project?.id ?? null } : {}),
      collection_method: method,
      billing_day: Number(billingDay),
      start_date: startDate,
      end_date: endDate || null,
      vat_rate: Number(vatRate) || 0,
      payment_terms_days: Number(terms) || 0,
      auto_send: autoSend,
      notes: notes || null,
      lines: lines
        .filter((l) => l.description.trim())
        .map((l) => ({ package_id: l.package_id, description: l.description.trim(), qty: Number(l.qty) || 1, unit_price: Number(l.unit_price) || 0 })),
    }
    try {
      if (initial) {
        await apiFetch(`/api/retainers/${initial.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        router.push(`/retainers/${initial.id}`)
      } else {
        const res = await apiFetch<{ id: string }>('/api/retainers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        router.push(`/retainers/${res.id}`)
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the retainer.')
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={initial ? { href: `/retainers/${initial.id}`, label: initial.title } : { href: '/retainers', label: 'Retainers' }}
        eyebrow="Billing"
        title={initial ? 'Edit retainer' : 'New retainer'}
        description="A monthly invoice, raised and sent automatically, collected by Direct Debit or paid by bank transfer."
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <section className="os-card space-y-4 p-5">
            <label className="block space-y-1">
              <span className="field-label block">Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="SEO and hosting for Acme" className="os-input w-full" />
            </label>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="field-label block">Client</span>
                <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="os-select w-full">
                  <option value="">None</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="field-label block">Contact (gets the invoices)</span>
                <select value={contactId} onChange={(e) => setContactId(e.target.value)} className="os-select w-full">
                  <option value="">None</option>
                  {accountContacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.company ? `, ${c.company}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="field-label block">Workstream</span>
                <select value={workstreamId} onChange={(e) => setWorkstreamId(e.target.value)} className="os-select w-full">
                  <option value="">None</option>
                  {workstreams.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <EntityCombobox
                label="Engagement"
                entity="engagement"
                value={engagement?.id ?? ''}
                selectedLabel={engagement?.label}
                onChange={(opt) => setEngagement(opt.id ? { id: opt.id, label: opt.label } : null)}
                clearable
                placeholder="The engagement this bills for"
              />
              <EntityCombobox
                label="Project (optional)"
                entity="project"
                value={project?.id ?? ''}
                selectedLabel={project?.label}
                onChange={(opt) => setProject(opt.id ? { id: opt.id, label: opt.label } : null)}
                clearable
                placeholder="The project delivering it"
              />
            </div>
            <p className="text-xs text-[color:var(--text-3)]">
              Invoices from this retainer show on the engagement. Leave the engagement blank and a project under one fills it in.
            </p>
          </section>

          <section className="os-card p-5">
            <span className="field-label">Each month</span>
            <div className="mt-2 space-y-2">
              {lines.length === 0 ? (
                <p className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-6 text-center text-sm text-[color:var(--text-3)]">
                  Add a package or a line.
                </p>
              ) : null}
              {lines.map((line) => (
                <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_64px_110px_32px] items-center gap-2">
                  <input
                    value={line.description}
                    onChange={(e) => setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, description: e.target.value } : l)))}
                    aria-label="Description"
                    className="os-input min-w-0"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.qty}
                    aria-label="Quantity"
                    onChange={(e) => setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, qty: Number(e.target.value) } : l)))}
                    className="os-input text-right tabular-nums"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.unit_price}
                    aria-label="Monthly price in GBP"
                    onChange={(e) => setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, unit_price: Number(e.target.value) } : l)))}
                    className="os-input text-right tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setLines((cur) => cur.filter((l) => l.key !== line.key))}
                    aria-label="Remove line"
                    className="flex h-8 w-8 items-center justify-center rounded-control text-lg text-[color:var(--text-3)] hover:bg-[var(--red-dim)] hover:text-[color:var(--red-strong)]"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {packages.filter((p) => p.active).length > 0 ? (
                <select value="" onChange={(e) => addPackage(e.target.value)} aria-label="Add a package" className="os-select w-auto">
                  <option value="">+ Add package</option>
                  {packages
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatMoney(p.monthly_price)} a month)
                      </option>
                    ))}
                </select>
              ) : null}
              <button
                type="button"
                onClick={() => setLines((cur) => [...cur, { key: newKey(), package_id: null, description: '', qty: 1, unit_price: 0 }])}
                className="btn btn-ghost btn-sm"
              >
                + Add line
              </button>
            </div>
          </section>

          <section className="os-card space-y-4 p-5">
            <div className="space-y-2">
              <span className="field-label block">How the client pays</span>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['direct_debit', 'Direct Debit (GoCardless)'],
                    ['bank_transfer', 'Bank transfer'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setMethod(value)}
                    className={`rounded-pill border px-3 py-1 text-xs font-medium ${
                      method === value
                        ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                        : 'border-[color:var(--border)] text-[color:var(--text-2)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-[color:var(--text-3)]">
                {method === 'direct_debit'
                  ? 'The invoice goes out a week before the billing day and is collected on it. Until the client sets up the Direct Debit, invoices show your bank details.'
                  : 'The invoice goes out on the billing day with your bank details and automatic reminders.'}
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <label className="block space-y-1">
                <span className="field-label block">Billing day</span>
                <input type="number" min={1} max={28} value={billingDay} onChange={(e) => setBillingDay(Number(e.target.value))} className="os-input w-full" />
              </label>
              <label className="block space-y-1">
                <span className="field-label block">Start</span>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="os-input w-full" />
              </label>
              <label className="block space-y-1">
                <span className="field-label block">End (optional)</span>
                <input type="date" value={endDate ?? ''} onChange={(e) => setEndDate(e.target.value)} className="os-input w-full" />
              </label>
              <label className="block space-y-1">
                <span className="field-label block">VAT %</span>
                <input type="number" min={0} max={100} step="0.01" value={vatRate} onChange={(e) => setVatRate(Number(e.target.value))} className="os-input w-full" />
              </label>
            </div>
            {method === 'bank_transfer' ? (
              <label className="block max-w-[200px] space-y-1">
                <span className="field-label block">Payment terms (days)</span>
                <input type="number" min={0} max={90} value={terms} onChange={(e) => setTerms(Number(e.target.value))} className="os-input w-full" />
              </label>
            ) : null}
            <label className="inline-flex items-center gap-2 text-sm text-[color:var(--text-2)]">
              <input type="checkbox" checked={autoSend} onChange={(e) => setAutoSend(e.target.checked)} className="!m-0 !h-4 !w-4" />
              Email each invoice to the client automatically (off: it waits as a draft for you to send)
            </label>
            <label className="block space-y-1">
              <span className="field-label block">Note on each invoice (optional)</span>
              <textarea value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} className="os-textarea w-full text-sm" />
            </label>
          </section>
        </div>

        <aside className="space-y-4 self-start lg:sticky lg:top-6">
          <div className="os-card p-5">
            <p className="text-xs font-medium text-[color:var(--text-3)]">Each month</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">{formatMoney(totals.total)}</p>
            <p className="text-xs text-[color:var(--text-3)]">{totals.vat_amount > 0 ? `incl. ${formatMoney(totals.vat_amount)} VAT` : 'No VAT'}</p>
            <p className="mt-2 text-sm text-[color:var(--text-2)]">{formatMoney(totals.total * 12)} a year</p>
            {error ? <p className="mt-3 rounded-card bg-[var(--red-dim)] px-3 py-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}
            <button type="button" disabled={busy || !title.trim() || lines.length === 0} onClick={save} className="btn btn-primary mt-4 w-full justify-center">
              {busy ? 'Saving' : initial ? 'Save changes' : 'Create retainer'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
