'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState, useTransition } from 'react'
import { duplicateTemplate, resetTemplate, saveTemplate } from '@/app/(os)/settings/contracts/actions'
import ContractView from '@/components/contracts/ContractView'
import { renderContract } from '@/lib/contracts/render'
import type { ContractClause, ContractParty, ContractTemplate, ContractTerms } from '@/lib/contracts/types'

const SAMPLE_CLIENT: ContractParty = {
  legal_name: 'Example Client Ltd',
  company_number: '01234567',
  address: '1 High Street, Brentwood, CM14 4AA',
  email: 'owner@example.co.uk',
  signatory_name: 'Sam Example',
  signatory_role: 'Director',
}

function newId(): string {
  return `clause-${Math.random().toString(36).slice(2, 8)}`
}

function ClauseList({ label, items, onChange, numbered }: { label: string; items: ContractClause[]; onChange: (next: ContractClause[]) => void; numbered: boolean }) {
  const update = (index: number, patch: Partial<ContractClause>) => onChange(items.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  const move = (index: number, delta: number) => {
    const next = [...items]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item!)
    onChange(next)
  }
  return (
    <div className="space-y-3">
      <p className="field-label">{label}</p>
      {items.map((clause, index) => (
        <div key={clause.id} className="rounded-control border border-[color:var(--border)] p-3">
          <div className="flex items-center gap-2">
            <span className="w-8 shrink-0 text-sm tabular-nums text-[color:var(--text-3)]">{numbered ? `${index + 1}.` : `S${index + 2}`}</span>
            <input value={clause.heading} onChange={(e) => update(index, { heading: e.target.value })} className="os-input min-w-0 flex-1 font-medium" placeholder="Heading" aria-label="Clause heading" />
            <button type="button" className="btn btn-text btn-sm" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move up">
              ↑
            </button>
            <button type="button" className="btn btn-text btn-sm" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label="Move down">
              ↓
            </button>
            <button
              type="button"
              className="btn btn-text btn-sm text-[color:var(--red-strong)]"
              onClick={() => {
                if (window.confirm(`Remove "${clause.heading || 'this clause'}"?`)) onChange(items.filter((_, i) => i !== index))
              }}
            >
              Remove
            </button>
          </div>
          <textarea
            value={clause.body}
            onChange={(e) => update(index, { body: e.target.value })}
            rows={Math.min(18, Math.max(4, Math.ceil(clause.body.length / 110) + clause.body.split('\n').length))}
            className="os-input mt-2 w-full font-[family-name:var(--mono)] text-xs leading-relaxed"
            aria-label={`${clause.heading} text`}
          />
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...items, { id: newId(), heading: '', body: '' }])}>
        Add {numbered ? 'clause' : 'schedule'}
      </button>
    </div>
  )
}

/**
 * Edit one agreement template: name, heading, intro, default terms, every
 * clause and schedule, with a live preview on sample data. Blank lines split
 * a clause into numbered paragraphs; lines starting "- " are bullets.
 */
export default function ContractTemplateEditor({ template, hasDefault, provider }: { template: ContractTemplate; hasDefault: boolean; provider: ContractParty }) {
  const router = useRouter()
  const [name, setName] = useState(template.name)
  const [description, setDescription] = useState(template.description ?? '')
  const [active, setActive] = useState(template.active)
  const [title, setTitle] = useState(template.title)
  const [intro, setIntro] = useState(template.intro)
  const [clauses, setClauses] = useState(template.clauses)
  const [schedules, setSchedules] = useState(template.schedules)
  const [defaults, setDefaults] = useState<ContractTerms>({ ...template.defaults, start_date: null })
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [pending, start] = useTransition()
  const [preview, setPreview] = useState(false)

  const rendered = useMemo(
    () =>
      renderContract({
        template: { title, intro, clauses, schedules, defaults },
        provider,
        client: SAMPLE_CLIENT,
        reference: 'QT-0000',
        services: [
          { title: 'Example monthly service', detail: 'As described in the proposal', qty: 1, unit_price: 50, monthly: true },
          { title: 'Example set-up', detail: null, qty: 1, unit_price: 250, monthly: false },
        ],
        vat_rate: 0,
        payment_terms: 'Monthly by Direct Debit through GoCardless.',
        terms: defaults,
      }),
    [title, intro, clauses, schedules, defaults, provider]
  )

  function save() {
    setMessage(null)
    start(async () => {
      const result = await saveTemplate({
        id: template.id,
        name,
        description: description || null,
        active,
        content: { title, intro, clauses, schedules, defaults: { ...defaults, start_date: null } },
      })
      setMessage(result.error ? { tone: 'error', text: result.error } : { tone: 'ok', text: 'Saved. New agreements use this wording.' })
      if (!result.error) router.refresh()
    })
  }

  function reset() {
    if (!window.confirm('Put every clause back to the original wording? Your edits to this template are lost.')) return
    start(async () => {
      const result = await resetTemplate(template.id, template.slug)
      if (result.error) setMessage({ tone: 'error', text: result.error })
      else window.location.reload()
    })
  }

  function duplicate() {
    start(async () => {
      const result = await duplicateTemplate(template.id)
      if (result.error) setMessage({ tone: 'error', text: result.error })
      else if (result.slug) router.push(`/settings/contracts/${result.slug}`)
    })
  }

  const num = (key: keyof ContractTerms, label: string, step = 1) => (
    <label className="block text-sm">
      <span className="field-label block">{label}</span>
      <input
        type="number"
        min={0}
        step={step}
        value={Number(defaults[key] ?? 0)}
        onChange={(e) => setDefaults({ ...defaults, [key]: Number(e.target.value) })}
        className="os-input mt-1.5 w-full"
      />
    </label>
  )

  return (
    <div className="space-y-5">
      <section className="os-card space-y-4 p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block text-sm">
            <span className="field-label block">Name in the OS</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="os-input mt-1.5 w-full" />
          </label>
          <label className="block text-sm">
            <span className="field-label block">Heading on the agreement</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="os-input mt-1.5 w-full" />
          </label>
          <label className="block text-sm md:col-span-2">
            <span className="field-label block">What it is for</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} className="os-input mt-1.5 w-full" />
          </label>
          <label className="block text-sm md:col-span-2">
            <span className="field-label block">Opening paragraph</span>
            <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} className="os-input mt-1.5 w-full" />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-[color:var(--text-2)]">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Offer this template on quotes and new agreements
        </label>
      </section>

      <section className="os-card space-y-3 p-5 sm:p-6">
        <h3 className="text-base font-semibold text-[color:var(--text)]">Default terms</h3>
        <p className="text-sm text-[color:var(--text-2)]">Used unless a quote or agreement overrides them.</p>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {num('initial_term_months', 'Minimum term (months, 0 = rolling)')}
          {num('notice_days', 'Notice (days)')}
          {num('payment_days', 'Invoice payment (days)')}
          {num('liability_months', 'Liability cap (months of fees)')}
          {num('uptime_percent', 'Uptime target (%)', 0.01)}
          {num('response_hours', 'Support response (working hours)')}
        </div>
      </section>

      <section className="os-card space-y-5 p-5 sm:p-6">
        <ClauseList label="Clauses" items={clauses} onChange={setClauses} numbered />
        <p className="text-xs text-[color:var(--text-3)]">Schedule 1 (services and fees) is built from the quote or agreement lines. These come after it.</p>
        <ClauseList label="Schedules" items={schedules} onChange={setSchedules} numbered={false} />
      </section>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-3 shadow-sm">
        {message ? <p className={`mr-auto text-sm ${message.tone === 'error' ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text-2)]'}`}>{message.text}</p> : <span className="mr-auto" />}
        {rendered.missing.length > 0 ? <p className="text-xs text-[color:var(--amber-strong)]">Unknown placeholders: {rendered.missing.join(', ')}</p> : null}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreview((v) => !v)}>
          {preview ? 'Hide preview' : 'Preview'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={duplicate} disabled={pending}>
          Duplicate
        </button>
        {hasDefault ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset} disabled={pending}>
            Reset wording
          </button>
        ) : null}
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : 'Save template'}
        </button>
      </div>

      {preview ? (
        <section className="os-card p-5 sm:p-6">
          <p className="mb-4 text-xs text-[color:var(--text-3)]">Preview with an example client and example services.</p>
          <ContractView doc={rendered} />
        </section>
      ) : null}
    </div>
  )
}
