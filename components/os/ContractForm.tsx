'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import TermsFields, { draftToTerms, termsToDraft, type TermsDraft } from '@/components/contracts/TermsFields'
import { apiFetch } from '@/lib/api-fetch'
import type { ContractKind, ContractService, ContractTerms } from '@/lib/contracts/types'

export interface ContractFormOptions {
  templates: { id: string; name: string; kind: ContractKind; defaults: ContractTerms }[]
  accounts: { id: string; name: string; company_number: string | null; address: string | null }[]
  contacts: { id: string; name: string; email: string | null; account_id: string | null; role: string | null }[]
  engagements: { id: string; label: string; account_id: string | null }[]
  retainers: { id: string; label: string; account_id: string | null }[]
}

export interface ContractFormValues {
  template_id: string
  account_id: string | null
  contact_id: string | null
  engagement_id: string | null
  retainer_id: string | null
  client: { legal_name: string; company_number: string; address: string; email: string; signatory_name: string; signatory_role: string }
  services: ContractService[]
  vat_rate: number
  payment_terms: string
  terms: Partial<ContractTerms>
}

const blankService = (): ContractService => ({ title: '', detail: '', qty: 1, unit_price: 0, monthly: true })

/** Create or edit a standalone agreement draft. */
export default function ContractForm({ contractId, options, initial }: { contractId: string | null; options: ContractFormOptions; initial: ContractFormValues }) {
  const router = useRouter()
  const [v, setV] = useState<ContractFormValues>(initial)
  const [terms, setTerms] = useState<TermsDraft>(termsToDraft(initial.terms))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const template = options.templates.find((t) => t.id === v.template_id) ?? null
  const contacts = useMemo(() => options.contacts.filter((c) => !v.account_id || c.account_id === v.account_id), [options.contacts, v.account_id])
  const engagements = options.engagements.filter((e) => !v.account_id || e.account_id === v.account_id)
  const retainers = options.retainers.filter((r) => !v.account_id || r.account_id === v.account_id)

  const set = <K extends keyof ContractFormValues>(key: K, value: ContractFormValues[K]) => setV((prev) => ({ ...prev, [key]: value }))
  const setClient = (key: keyof ContractFormValues['client'], value: string) => setV((prev) => ({ ...prev, client: { ...prev.client, [key]: value } }))
  const setService = (index: number, patch: Partial<ContractService>) =>
    setV((prev) => ({ ...prev, services: prev.services.map((s, i) => (i === index ? { ...s, ...patch } : s)) }))

  function pickAccount(id: string) {
    const account = options.accounts.find((a) => a.id === id) ?? null
    setV((prev) => ({
      ...prev,
      account_id: id || null,
      contact_id: null,
      engagement_id: null,
      retainer_id: null,
      client: account
        ? { ...prev.client, legal_name: account.name, company_number: account.company_number ?? '', address: account.address ?? prev.client.address }
        : prev.client,
    }))
  }

  function pickContact(id: string) {
    const contact = options.contacts.find((c) => c.id === id) ?? null
    setV((prev) => ({
      ...prev,
      contact_id: id || null,
      client: contact ? { ...prev.client, signatory_name: contact.name, email: contact.email ?? prev.client.email, signatory_role: contact.role ?? prev.client.signatory_role } : prev.client,
    }))
  }

  async function save() {
    setSaving(true)
    setError(null)
    const payload = {
      template_id: v.template_id,
      account_id: v.account_id,
      contact_id: v.contact_id,
      engagement_id: v.engagement_id,
      retainer_id: v.retainer_id,
      client: {
        legal_name: v.client.legal_name,
        company_number: v.client.company_number || null,
        address: v.client.address || null,
        email: v.client.email,
        signatory_name: v.client.signatory_name,
        signatory_role: v.client.signatory_role || null,
      },
      services: v.services.map((s) => ({ ...s, detail: s.detail || null, qty: Number(s.qty) || 0, unit_price: Number(s.unit_price) || 0 })),
      vat_rate: Number(v.vat_rate) || 0,
      payment_terms: v.payment_terms || null,
      terms: draftToTerms(terms),
    }
    try {
      if (contractId) {
        await apiFetch(`/api/contracts/${contractId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        router.push(`/contracts/${contractId}`)
        router.refresh()
      } else {
        const res = await apiFetch<{ id: string }>(`/api/contracts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        router.push(`/contracts/${res.id}`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
      setSaving(false)
    }
  }

  const select = (label: string, value: string | null, onChange: (id: string) => void, items: { id: string; label: string }[], empty: string) => (
    <label className="block text-sm">
      <span className="field-label block">{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="os-input mt-1.5 w-full">
        <option value="">{empty}</option>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.label}
          </option>
        ))}
      </select>
    </label>
  )
  const text = (label: string, key: keyof ContractFormValues['client'], props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="field-label block">{label}</span>
      <input value={v.client[key]} onChange={(e) => setClient(key, e.target.value)} className="os-input mt-1.5 w-full" {...props} />
    </label>
  )

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-5">
        <section className="os-card space-y-4 p-5">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Client</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {select('Account', v.account_id, pickAccount, options.accounts.map((a) => ({ id: a.id, label: a.name })), 'No account')}
            {select('Contact who signs', v.contact_id, pickContact, contacts.map((c) => ({ id: c.id, label: c.name })), 'Type below')}
            {text('Legal name', 'legal_name', { required: true, placeholder: 'Add Shutters Ltd' })}
            {text('Company number', 'company_number')}
            <label className="block text-sm md:col-span-2">
              <span className="field-label block">Address</span>
              <input value={v.client.address} onChange={(e) => setClient('address', e.target.value)} className="os-input mt-1.5 w-full" />
            </label>
            {text('Signs as', 'signatory_name', { required: true })}
            {text('Role', 'signatory_role')}
            {text('Email for the signing link', 'email', { type: 'email', required: true })}
          </div>
        </section>

        <section className="os-card space-y-3 p-5">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Services and fees</h2>
          <p className="text-sm text-[color:var(--text-2)]">These become Schedule 1.</p>
          {v.services.map((s, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 rounded-control border border-[color:var(--border)] p-3">
              <input value={s.title} onChange={(e) => setService(i, { title: e.target.value })} placeholder="Service" className="os-input col-span-12 md:col-span-5" aria-label="Service" />
              <input type="number" min={0} step="any" value={s.qty} onChange={(e) => setService(i, { qty: Number(e.target.value) })} className="os-input col-span-3 md:col-span-1" aria-label="Quantity" />
              <input type="number" min={0} step="0.01" value={s.unit_price} onChange={(e) => setService(i, { unit_price: Number(e.target.value) })} className="os-input col-span-4 md:col-span-2" aria-label="Price" />
              <select value={s.monthly ? 'monthly' : 'once'} onChange={(e) => setService(i, { monthly: e.target.value === 'monthly' })} className="os-input col-span-5 md:col-span-3" aria-label="Billing">
                <option value="monthly">A month</option>
                <option value="once">One-off</option>
              </select>
              <button type="button" className="btn btn-text btn-sm col-span-12 justify-self-end md:col-span-1" onClick={() => set('services', v.services.filter((_, j) => j !== i))} disabled={v.services.length === 1}>
                Remove
              </button>
              <input value={s.detail ?? ''} onChange={(e) => setService(i, { detail: e.target.value })} placeholder="What is included (optional)" className="os-input col-span-12" aria-label="Detail" />
            </div>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => set('services', [...v.services, blankService()])}>
            Add service
          </button>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[8rem_minmax(0,1fr)]">
            <label className="block text-sm">
              <span className="field-label block">VAT %</span>
              <input type="number" min={0} max={100} step="0.01" value={v.vat_rate} onChange={(e) => set('vat_rate', Number(e.target.value))} className="os-input mt-1.5 w-full" />
            </label>
            <label className="block text-sm">
              <span className="field-label block">Payment arrangements</span>
              <input value={v.payment_terms} onChange={(e) => set('payment_terms', e.target.value)} className="os-input mt-1.5 w-full" placeholder="Monthly by Direct Debit through GoCardless" />
            </label>
          </div>
        </section>
      </div>

      <aside className="space-y-5">
        <section className="os-card space-y-4 p-5">
          {select('Template', v.template_id, (id) => set('template_id', id), options.templates.map((t) => ({ id: t.id, label: t.name })), 'Choose a template')}
          {template ? <TermsFields kind={template.kind} defaults={template.defaults} value={terms} onChange={setTerms} /> : null}
        </section>
        <section className="os-card space-y-4 p-5">
          <h2 className="text-sm font-semibold text-[color:var(--text)]">Linked to</h2>
          {select('Engagement', v.engagement_id, (id) => set('engagement_id', id || null), engagements.map((e) => ({ id: e.id, label: e.label })), 'None')}
          {select('Retainer', v.retainer_id, (id) => set('retainer_id', id || null), retainers.map((r) => ({ id: r.id, label: r.label })), 'None')}
          <p className="text-xs text-[color:var(--text-3)]">The signed copy is filed in the engagement&apos;s Drive folder.</p>
        </section>
        {error ? <p className="text-sm text-[color:var(--red-strong)]">{error}</p> : null}
        <button type="button" className="btn btn-primary w-full justify-center" disabled={saving || !v.template_id} onClick={save}>
          {saving ? 'Saving…' : contractId ? 'Save draft' : 'Create draft'}
        </button>
      </aside>
    </div>
  )
}
