'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import PageHeader from '@/components/ui/PageHeader'
import PricingTierSelector from './PricingTierSelector'
import EntityCombobox from './EntityCombobox'
import { apiFetch } from '@/lib/api-fetch'
import QuoteDocument from '@/components/quote/QuoteDocument'
import type { CompanySettings } from '@/lib/company-settings'
import { formatInvoiceDate } from '@/lib/invoices/schedule'
import { formatMoney as formatMoneyIn } from '@/lib/money'
import { buildPublicItems } from '@/lib/quotes/projection'
import { defaultSelection, selectionTotals } from '@/lib/quotes/selection'
import type {
  Account,
  Contact,
  PricingTier,
  PricingType,
  ProjectListItem,
  Quote,
  QuoteLineItem,
  QuoteScope,
  QuoteStatus,
  ServicePackage,
  Workstream,
} from '@/lib/types'

function createEmptyPhase(): QuoteScope {
  return {
    phase: '',
    description: '',
    deliverables: [],
    duration: '',
  }
}

function createEmptyLineItem(type: QuoteLineItem['type'] = 'fixed'): QuoteLineItem {
  return {
    id: crypto.randomUUID(),
    description: '',
    qty: 1,
    unit_price: 0,
    type,
  }
}

const VALID_CHIPS = [14, 30, 60, 90]

const PAYMENT_CHIPS: Array<{ label: string; text: string }> = [
  { label: '50% deposit, 50% on completion', text: 'Payment terms: 50% deposit on acceptance, 50% on completion.' },
  { label: '100% on acceptance', text: 'Payment terms: 100% on acceptance, before work starts.' },
  { label: 'On completion', text: 'Payment terms: invoiced in full on completion, payable within 14 days.' },
  { label: 'Monthly in arrears', text: 'Payment terms: invoiced monthly in arrears, payable within 14 days.' },
]

function addDaysIso(date: string, days: number) {
  if (!date) return ''
  const next = new Date(`${date}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

function Section({ step, title, hint, children }: { step: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="os-card p-5 sm:p-6">
      <div className="flex items-baseline gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-dim)] text-xs font-semibold text-[color:var(--accent-strong)]">{step}</span>
        <div>
          <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
          {hint ? <p className="mt-0.5 text-sm text-[color:var(--text-3)]">{hint}</p> : null}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  )
}

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next.toISOString().slice(0, 10)
}

function formatMoney(value: number) {
  return formatMoneyIn(value, 'GBP')
}

function buildStarterLineItems(
  pricingType: PricingType,
  tier: PricingTier
): QuoteLineItem[] {
  if (pricingType === 'time_and_materials') {
    return [
      {
        id: crypto.randomUUID(),
        description: 'Development (hourly)',
        qty: 1,
        unit_price: tier.hourly_rate,
        type: 'hourly',
      },
      {
        id: crypto.randomUUID(),
        description: 'Project management',
        qty: 1,
        unit_price: Math.round(tier.hourly_rate * 0.1),
        type: 'hourly',
      },
      {
        id: crypto.randomUUID(),
        description: 'Hosting & maintenance (monthly)',
        qty: 1,
        unit_price: tier.hosting_maintenance,
        type: 'fixed',
      },
    ]
  }

  if (pricingType === 'milestone') {
    return [
      {
        id: crypto.randomUUID(),
        description: 'Milestone 1 - Discovery & Design',
        qty: 1,
        unit_price: 0,
        type: 'milestone',
      },
      {
        id: crypto.randomUUID(),
        description: 'Milestone 2 - Development',
        qty: 1,
        unit_price: 0,
        type: 'milestone',
      },
      {
        id: crypto.randomUUID(),
        description: 'Milestone 3 - Testing & Launch',
        qty: 1,
        unit_price: 0,
        type: 'milestone',
      },
      {
        id: crypto.randomUUID(),
        description: 'Hosting & maintenance (monthly)',
        qty: 1,
        unit_price: tier.hosting_maintenance,
        type: 'fixed',
      },
    ]
  }

  return [
    {
      id: crypto.randomUUID(),
      description: 'Project development',
      qty: 1,
      unit_price: 0,
      type: 'fixed',
    },
    {
      id: crypto.randomUUID(),
      description: 'Project management',
      qty: 1,
      unit_price: 0,
      type: 'fixed',
    },
    {
      id: crypto.randomUUID(),
      description: 'Hosting & maintenance (monthly)',
      qty: 1,
      unit_price: tier.hosting_maintenance,
      type: 'fixed',
    },
  ]
}

interface QuoteFormProps {
  accounts: Account[]
  contacts: Contact[]
  workstreams: Workstream[]
  projects: ProjectListItem[]
  initialQuote?: Quote | null
  initialAccountId?: string
  initialEnquiryId?: string
  initialPricingTierId?: string
  initialProjectId?: string
  initialProjectScope?: QuoteScope[]
  /** For the live preview's From block. */
  companySettings?: CompanySettings | null
  /** The monthly package catalogue (SEO, hosting, maintenance). */
  packages?: ServicePackage[]
}

export default function QuoteForm({
  accounts,
  contacts,
  workstreams,
  projects,
  initialQuote = null,
  initialAccountId = '',
  initialEnquiryId = '',
  initialPricingTierId = '',
  initialProjectId = '',
  initialProjectScope = [],
  companySettings = null,
  packages = [],
}: QuoteFormProps) {
  const router = useRouter()
  const [title, setTitle] = useState(initialQuote?.title ?? '')
  const [accountId, setAccountId] = useState(initialQuote?.account_id ?? initialAccountId)
  const [contactId, setContactId] = useState(initialQuote?.contact_id ?? '')
  const [workstreamId, setWorkstreamId] = useState(initialQuote?.workstream_id ?? '')
  const [projectId, setProjectId] = useState(initialQuote?.project_id ?? initialProjectId)
  const [pricingType, setPricingType] = useState<PricingType>(initialQuote?.pricing_type ?? 'fixed')
  const [validUntil, setValidUntil] = useState(
    initialQuote?.valid_until ?? addDays(new Date(), 30)
  )
  const [issueDate, setIssueDate] = useState(
    initialQuote?.issue_date ?? new Date().toISOString().slice(0, 10)
  )
  const [summary, setSummary] = useState(initialQuote?.summary ?? '')
  const [scope, setScope] = useState<QuoteScope[]>(
    initialQuote?.scope.length
      ? initialQuote.scope
      : initialProjectScope.length
        ? initialProjectScope
        : [createEmptyPhase()]
  )
  const [lineItems, setLineItems] = useState<QuoteLineItem[]>(
    initialQuote?.line_items.length ? initialQuote.line_items : []
  )
  const [vatRate, setVatRate] = useState(String(initialQuote?.vat_rate ?? 20))
  const [paymentTerms, setPaymentTerms] = useState(
    initialQuote?.payment_terms ?? 'Payment terms: 50% deposit on acceptance, 50% on completion.'
  )
  const [notes, setNotes] = useState(initialQuote?.notes ?? '')
  const [internalNotes, setInternalNotes] = useState(initialQuote?.internal_notes ?? '')
  const [savingAs, setSavingAs] = useState<QuoteStatus | 'edit' | 'send' | null>(null)
  const [refreshingFromEnquiry, setRefreshingFromEnquiry] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deliverableDrafts, setDeliverableDrafts] = useState<Record<number, string>>({})
  const [draggingPhaseIndex, setDraggingPhaseIndex] = useState<number | null>(null)
  const [quoteRecord, setQuoteRecord] = useState<Quote | null>(initialQuote)
  const [pricingTierId, setPricingTierId] = useState<string | null>(
    initialQuote?.pricing_tier_id ?? initialPricingTierId ?? null
  )
  const [pricingTier, setPricingTier] = useState<PricingTier | null>(
    initialQuote?.pricing_tier ?? null
  )
  const [lineItemsMode, setLineItemsMode] = useState<'empty' | 'auto' | 'manual'>(
    initialQuote?.line_items.length ? 'manual' : 'empty'
  )
  const [showTierNotice, setShowTierNotice] = useState(false)

  const filteredContacts = useMemo(
    () => contacts.filter((contact) => !accountId || contact.account_id === accountId),
    [accountId, contacts]
  )
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects]
  )

  useEffect(() => {
    if (!pricingTier || lineItemsMode !== 'auto') {
      return
    }

    setLineItems(buildStarterLineItems(pricingType, pricingTier))
  }, [lineItemsMode, pricingTier, pricingType])

  function updatePhase(index: number, patch: Partial<QuoteScope>) {
    setScope((current) => current.map((phase, phaseIndex) => (phaseIndex === index ? { ...phase, ...patch } : phase)))
  }

  function movePhase(fromIndex: number, toIndex: number) {
    setScope((current) => {
      const next = [...current]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return next
    })
  }

  function updateLineItem(id: string, patch: Partial<QuoteLineItem>) {
    setLineItemsMode('manual')
    setLineItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function removeLineItem(id: string) {
    setLineItemsMode('manual')
    setLineItems((current) => (current.length === 1 ? current : current.filter((item) => item.id !== id)))
  }

  function applyStarterItemsForTier(tier: PricingTier) {
    setLineItems(buildStarterLineItems(pricingType, tier))
    setLineItemsMode('auto')
    setShowTierNotice(false)
  }

  function applyQuoteToForm(nextQuote: Quote) {
    setQuoteRecord(nextQuote)
    setTitle(nextQuote.title)
    setAccountId(nextQuote.account_id ?? '')
    setContactId(nextQuote.contact_id ?? '')
    setWorkstreamId(nextQuote.workstream_id ?? '')
    setProjectId(nextQuote.project_id ?? '')
    setPricingType(nextQuote.pricing_type)
    setValidUntil(nextQuote.valid_until ?? addDays(new Date(), 30))
    setIssueDate(nextQuote.issue_date ?? new Date().toISOString().slice(0, 10))
    setSummary(nextQuote.summary ?? '')
    setScope(nextQuote.scope.length ? nextQuote.scope : [createEmptyPhase()])
    setLineItems(nextQuote.line_items.length ? nextQuote.line_items : [])
    setVatRate(String(nextQuote.vat_rate ?? 20))
    setPaymentTerms(
      nextQuote.payment_terms ??
        'Payment terms: 50% deposit on acceptance, 50% on completion.'
    )
    setNotes(nextQuote.notes ?? '')
    setInternalNotes(nextQuote.internal_notes ?? '')
    setPricingTierId(nextQuote.pricing_tier_id ?? null)
    setPricingTier(nextQuote.pricing_tier ?? null)
    setLineItemsMode(nextQuote.line_items.length ? 'manual' : 'empty')
    setShowTierNotice(false)
    setError(null)
  }

  async function refreshFromEnquiry() {
    if (!quoteRecord?.id || !quoteRecord.enquiry_id || refreshingFromEnquiry) {
      return
    }

    setRefreshingFromEnquiry(true)
    setError(null)

    try {
      const response = await apiFetch<{ quote: Quote }>(
        '/api/quotes/ai-draft',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enquiry_id: quoteRecord.enquiry_id,
            quote_id: quoteRecord.id,
            pricing_tier_id: pricingTierId ?? undefined,
            force_regenerate: true,
          }),
        }
      )

      applyQuoteToForm(response.quote)
      router.refresh()
    } catch (regenerateError) {
      setError(
        regenerateError instanceof Error
          ? regenerateError.message
          : 'Failed to refresh quote from enquiry'
      )
    } finally {
      setRefreshingFromEnquiry(false)
    }
  }

  async function submitQuote(nextStatus: QuoteStatus | 'edit' | 'send') {
    setSavingAs(nextStatus)
    setError(null)

    const sanitizedScope = scope
      .map((phase) => ({
        phase: phase.phase.trim(),
        description: phase.description.trim(),
        deliverables: phase.deliverables.map((deliverable) => deliverable.trim()).filter(Boolean),
        duration: phase.duration.trim(),
        // Carried through untouched: the form does not edit these, and dropping
        // them on save would cut the proposal's line-item join and the AI estimate.
        ...(phase.estimated_hours !== undefined ? { estimated_hours: phase.estimated_hours } : {}),
        ...(phase.line_item_id ? { line_item_id: phase.line_item_id } : {}),
      }))
      .filter((phase) => phase.phase || phase.description || phase.deliverables.length || phase.duration)

    const sanitizedLineItems = lineItems
      .map((item) => ({
        ...item,
        description: item.description.trim(),
        qty: Number(item.qty),
        unit_price: Number(item.unit_price),
      }))
      .filter((item) => item.description)

    // Link each unlinked scope phase to the line item it describes (exact name
    // match), so the proposal joins them by id from now on and renaming one
    // later does not break the card's description.
    const linkedScope = sanitizedScope.map((phase) => {
      if (phase.line_item_id && sanitizedLineItems.some((item) => item.id === phase.line_item_id)) return phase
      const match = sanitizedLineItems.find((item) => item.description === phase.phase)
      if (match) return { ...phase, line_item_id: match.id }
      const { line_item_id: _stale, ...rest } = phase
      void _stale
      return rest
    })

    if (!title.trim()) {
      setError('Title is required.')
      setSavingAs(null)
      return
    }

    if (sanitizedLineItems.some((item) => !Number.isFinite(item.qty) || !Number.isFinite(item.unit_price))) {
      setError('Each line item needs a valid quantity and unit price.')
      setSavingAs(null)
      return
    }

    try {
      const payload = {
        title,
        account_id: accountId || null,
        contact_id: contactId || null,
        workstream_id: workstreamId || null,
        project_id: projectId || null,
        enquiry_id: quoteRecord?.enquiry_id || initialEnquiryId || null,
        pricing_tier_id: pricingTierId,
        pricing_type: pricingType,
        valid_until: validUntil || null,
        issue_date: issueDate,
        summary,
        scope: linkedScope,
        line_items: sanitizedLineItems,
        vat_rate: Number(vatRate) || 0,
        payment_terms: paymentTerms,
        notes,
        internal_notes: internalNotes,
        status: nextStatus === 'edit' || nextStatus === 'send' ? quoteRecord?.status ?? 'draft' : nextStatus,
        ai_generated: quoteRecord?.ai_generated ?? false,
        ai_generated_at: quoteRecord?.ai_generated_at ?? null,
      }

      const response = quoteRecord
        ? await fetch(`/api/quotes/${quoteRecord.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await fetch('/api/quotes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save quote')
      }

      // Save and send lands on the quote page with the send dialog open.
      router.push(`/quotes/${data.quote.id}${nextStatus === 'send' ? '?send=1' : ''}`)
      router.refresh()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Failed to save quote')
      setSavingAs(null)
    }
  }

  const busy = savingAs !== null || refreshingFromEnquiry
  const canSend = !initialQuote || initialQuote.status === 'draft' || initialQuote.status === 'review'
  const clientName =
    accounts.find((a) => a.id === accountId)?.name ??
    contacts.find((c) => c.id === contactId)?.company ??
    contacts.find((c) => c.id === contactId)?.name ??
    null
  const contactName = contacts.find((c) => c.id === contactId)?.name ?? null
  const previewItems = buildPublicItems(
    lineItems.filter((item) => item.description.trim() || Number(item.unit_price) > 0),
    scope
  )
  const previewSelected = defaultSelection(previewItems)
  const previewTotals = selectionTotals(previewItems, previewSelected, Number(vatRate) || 0)
  const fullTotals = selectionTotals(previewItems, previewItems.filter((i) => i.optional).map((i) => i.id), Number(vatRate) || 0)
  const chip = (active: boolean) =>
    `rounded-pill border px-3 py-1 text-xs font-medium transition ${
      active
        ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
        : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
    }`

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        back={initialQuote ? { href: `/quotes/${initialQuote.id}`, label: initialQuote.quote_number } : { href: '/quotes', label: 'Quotes' }}
        eyebrow="Commercial"
        title={initialQuote ? `Edit ${initialQuote.quote_number}` : 'New quote'}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-5">
          <Section step={1} title="Who is it for" hint="The client, and what the quote is called on their page.">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-2 md:col-span-2">
                <span className="field-label block">Title</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="e.g. Booking app for Smith Electrical"
                  className="os-input w-full"
                />
              </label>

              <EntityCombobox
                label="Account"
                entity="account"
                value={accountId}
                selectedLabel={accounts.find((a) => a.id === accountId)?.name}
                onChange={(opt) => {
                  setAccountId(opt.id)
                  if (opt.id && contacts.every((contact) => contact.id !== contactId || contact.account_id !== opt.id)) {
                    setContactId('')
                  }
                }}
                clearable
              />

              <EntityCombobox
                label="Contact"
                entity="contact"
                value={contactId}
                selectedLabel={filteredContacts.find((c) => c.id === contactId)?.name}
                filters={accountId ? { account_id: accountId } : undefined}
                onChange={(opt) => setContactId(opt.id)}
                clearable
              />

              <EntityCombobox
                label="Project"
                entity="project"
                value={projectId}
                selectedLabel={projects.find((p) => p.id === projectId)?.name}
                onChange={(opt) => {
                  setProjectId(opt.id)
                  const project = projectsById.get(opt.id)
                  if (project?.account_id && !accountId) {
                    setAccountId(project.account_id)
                  }
                  if (project?.workstream_id && !workstreamId) {
                    setWorkstreamId(project.workstream_id)
                  }
                }}
                clearable
              />

              <label className="space-y-2">
                <span className="field-label block">Workstream</span>
                <select value={workstreamId} onChange={(event) => setWorkstreamId(event.target.value)} className="os-select w-full">
                  <option value="">No workstream</option>
                  {workstreams.map((workstream) => (
                    <option key={workstream.id} value={workstream.id}>
                      {workstream.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </Section>

          <Section step={2} title="What is included" hint="The summary is the first thing the client reads. Optional lines can be switched off on their page.">
            <label className="block space-y-2">
              <span className="field-label block">Summary</span>
              <textarea
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                rows={3}
                placeholder="A short paragraph on what this quote covers and why."
                className="os-textarea w-full"
              />
            </label>

            <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
              <div className="space-y-2">
                <span className="field-label block">Pricing tier</span>
                <PricingTierSelector
                  value={pricingTierId}
                  autoApplyInitialSelection={!initialQuote}
                  onChange={(tier) => {
                    setPricingTierId(tier?.id ?? null)
                    setPricingTier(tier)
                  }}
                  onRatesApplied={(tier) => {
                    setPricingTierId(tier.id)
                    setPricingTier(tier)

                    if (lineItems.length === 0) {
                      applyStarterItemsForTier(tier)
                      return
                    }

                    setLineItemsMode('manual')
                    setShowTierNotice(true)
                  }}
                />
              </div>
              <div className="space-y-2">
                <span className="field-label block">Pricing type</span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['fixed', 'Fixed'],
                      ['time_and_materials', 'Time and materials'],
                      ['milestone', 'Milestones'],
                    ] as const
                  ).map(([value, label]) => (
                    <button key={value} type="button" onClick={() => setPricingType(value)} className={chip(pricingType === value)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {showTierNotice ? (
              <div className="mt-4 flex items-start justify-between gap-4 rounded-card border border-[color:var(--accent)]/30 bg-[var(--accent-dim)] px-4 py-3 text-sm text-[color:var(--accent-strong)]">
                <p>Tier updated. Adjust line rates by hand if needed.</p>
                <button type="button" onClick={() => setShowTierNotice(false)} className="btn btn-ghost btn-sm shrink-0">
                  Dismiss
                </button>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <span className="field-label">Lines</span>
              {lineItems.length > 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setLineItems((current) => current.map((item) => (item.qty * item.unit_price > 0 ? { ...item, optional: true } : item)))
                  }
                  className="text-xs font-medium text-[color:var(--accent-strong)] hover:underline"
                >
                  Make all optional
                </button>
              ) : null}
            </div>
            <div className="mt-2 space-y-3">
              {lineItems.length === 0 ? (
                <div className="rounded-card border border-dashed border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-6 text-center text-sm text-[color:var(--text-3)]">
                  No lines yet. Pick a pricing tier to start from its rates, or add your own.
                </div>
              ) : null}
              {lineItems.map((item) => (
                <div key={item.id} className="rounded-card border border-[color:var(--border)] p-3">
                  <div className="flex items-center gap-2">
                    <input
                      value={item.description}
                      onChange={(event) => updateLineItem(item.id, { description: event.target.value })}
                      aria-label="Line item title"
                      placeholder="What they get"
                      className="os-input min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => removeLineItem(item.id)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-lg text-[color:var(--text-3)] hover:bg-[var(--red-dim)] hover:text-[color:var(--red-strong)]"
                      aria-label="Remove line"
                    >
                      ×
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-[minmax(0,1fr)_64px_100px] items-center gap-2 sm:grid-cols-[120px_72px_120px_minmax(0,1fr)]">
                    <select
                      value={item.type}
                      onChange={(event) => updateLineItem(item.id, { type: event.target.value as QuoteLineItem['type'] })}
                      aria-label="Line type"
                      className="os-select w-full"
                    >
                      <option value="fixed">Fixed</option>
                      <option value="hourly">Hourly</option>
                      <option value="milestone">Milestone</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.qty}
                      aria-label="Quantity"
                      onChange={(event) => updateLineItem(item.id, { qty: Number(event.target.value) })}
                      className="os-input w-full text-right tabular-nums"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.unit_price}
                      aria-label="Unit price in GBP"
                      onChange={(event) => updateLineItem(item.id, { unit_price: Number(event.target.value) })}
                      className="os-input w-full text-right tabular-nums"
                    />
                    <span className="col-span-3 text-right text-sm font-medium tabular-nums text-[color:var(--text)] sm:col-span-1">
                      {formatMoney(item.qty * item.unit_price)}
                      {item.billing === 'monthly' ? <span className="ml-1 text-xs font-normal text-[color:var(--text-3)]">a month</span> : null}
                    </span>
                  </div>
                  <textarea
                    value={item.detail ?? ''}
                    onChange={(event) => updateLineItem(item.id, { detail: event.target.value || undefined })}
                    maxLength={1000}
                    rows={2}
                    aria-label="Client description"
                    placeholder="Client description: what they get, in plain English"
                    className="os-textarea mt-2 w-full text-xs"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[color:var(--text-2)]">
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={item.optional === true}
                        onChange={(event) =>
                          updateLineItem(item.id, {
                            optional: event.target.checked || undefined,
                            ...(event.target.checked ? {} : { default_selected: undefined }),
                          })
                        }
                        className="!m-0 !h-4 !w-4"
                      />
                      Optional
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={item.billing === 'monthly'}
                        onChange={(event) => updateLineItem(item.id, { billing: event.target.checked ? 'monthly' : undefined })}
                        className="!m-0 !h-4 !w-4"
                      />
                      Monthly
                    </label>
                    {item.optional ? (
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.default_selected !== false}
                          onChange={(event) => updateLineItem(item.id, { default_selected: event.target.checked })}
                          className="!m-0 !h-4 !w-4"
                        />
                        On by default
                      </label>
                    ) : null}
                    {item.qty * item.unit_price === 0 && item.description.trim() ? <span className="text-[color:var(--emerald-strong)]">Shows as included</span> : null}
                    {!item.detail?.trim() &&
                    scope.some((phase) => phase.line_item_id === item.id || (phase.phase.trim() && phase.phase.trim() === item.description.trim())) ? (
                      <span className="text-[color:var(--text-3)]">Using scope description</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setLineItemsMode('manual')
                setLineItems((current) => [
                  ...current,
                  createEmptyLineItem(pricingType === 'milestone' ? 'milestone' : pricingType === 'time_and_materials' ? 'hourly' : 'fixed'),
                ])
              }}
              className="btn btn-ghost btn-sm mt-3"
            >
              + Add line
            </button>
            {packages.filter((p) => p.active).length > 0 ? (
              <select
                value=""
                aria-label="Add a monthly package"
                onChange={(event) => {
                  const pkg = packages.find((p) => p.id === event.target.value)
                  if (!pkg) return
                  setLineItemsMode('manual')
                  setLineItems((current) => [
                    ...current,
                    {
                      ...createEmptyLineItem('fixed'),
                      description: pkg.name,
                      unit_price: pkg.monthly_price,
                      billing: 'monthly',
                      package_id: pkg.id,
                      ...(pkg.description ? { detail: pkg.description } : {}),
                    },
                  ])
                }}
                className="os-select mt-3 ml-2 inline-block w-auto"
              >
                <option value="">+ Add monthly package</option>
                {packages
                  .filter((p) => p.active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatMoney(p.monthly_price)} a month)
                    </option>
                  ))}
              </select>
            ) : null}

            <details className="group mt-5 rounded-card border border-[color:var(--border)]" open={scope.some((p) => p.phase || p.description) && !initialQuote}>
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
                <span>
                  <span className="text-sm font-semibold text-[color:var(--text)]">Scope phases</span>
                  <span className="block text-xs text-[color:var(--text-3)]">
                    Optional. Duration and deliverables for each line, shown on the client page. Drag to reorder.
                  </span>
                </span>
                <span className="text-[color:var(--text-3)] transition group-open:rotate-180">⌄</span>
              </summary>
              <div className="space-y-3 border-t border-[color:var(--border)] p-4">
                {scope.map((phase, index) => (
                  <div
                    key={`${phase.phase}-${index}`}
                    draggable
                    onDragStart={() => setDraggingPhaseIndex(index)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => {
                      if (draggingPhaseIndex === null || draggingPhaseIndex === index) {
                        return
                      }
                      movePhase(draggingPhaseIndex, index)
                      setDraggingPhaseIndex(null)
                    }}
                    className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <span className="cursor-grab text-xs font-semibold text-[color:var(--text-3)]">⠿ Phase {index + 1}</span>
                      <button
                        type="button"
                        onClick={() => setScope((current) => current.filter((_, phaseIndex) => phaseIndex !== index))}
                        className="text-xs font-medium text-[color:var(--red-strong)] hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px]">
                      <input
                        value={phase.phase}
                        onChange={(event) => updatePhase(index, { phase: event.target.value })}
                        placeholder="Phase name (match a line title to link them)"
                        aria-label="Phase name"
                        className="os-input w-full"
                      />
                      <input
                        value={phase.duration}
                        onChange={(event) => updatePhase(index, { duration: event.target.value })}
                        placeholder="Duration, e.g. 2 weeks"
                        aria-label="Estimated duration"
                        className="os-input w-full"
                      />
                    </div>
                    <textarea
                      value={phase.description}
                      onChange={(event) => updatePhase(index, { description: event.target.value })}
                      rows={2}
                      placeholder="Description"
                      aria-label="Phase description"
                      className="os-textarea mt-3 w-full"
                    />
                    <div className="mt-3 flex flex-wrap gap-2">
                      {phase.deliverables.map((deliverable, deliverableIndex) => (
                        <button
                          key={`${deliverable}-${deliverableIndex}`}
                          type="button"
                          onClick={() =>
                            updatePhase(index, {
                              deliverables: phase.deliverables.filter((_, entryIndex) => entryIndex !== deliverableIndex),
                            })
                          }
                          className="rounded-pill border border-[color:var(--border)] bg-[var(--bg)] px-3 py-1 text-xs text-[color:var(--text-2)]"
                        >
                          {deliverable} ×
                        </button>
                      ))}
                      <input
                        value={deliverableDrafts[index] ?? ''}
                        onChange={(event) => setDeliverableDrafts((current) => ({ ...current, [index]: event.target.value }))}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter') {
                            return
                          }
                          event.preventDefault()
                          const value = (deliverableDrafts[index] ?? '').trim()
                          if (!value) {
                            return
                          }
                          updatePhase(index, { deliverables: [...phase.deliverables, value] })
                          setDeliverableDrafts((current) => ({ ...current, [index]: '' }))
                        }}
                        placeholder="Add a deliverable and press Enter"
                        aria-label="Add deliverable"
                        className="os-input min-w-[14rem] flex-1 px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                ))}
                <button type="button" onClick={() => setScope((current) => [...current, createEmptyPhase()])} className="btn btn-ghost btn-sm">
                  + Add phase
                </button>
              </div>
            </details>
          </Section>

          <Section step={3} title="Terms" hint="How long it stands, how it is paid, and anything else the client should know.">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-2">
                <span className="field-label block">Issue date</span>
                <input type="date" value={issueDate} onChange={(event) => setIssueDate(event.target.value)} className="os-input w-full" />
              </label>
              <div className="space-y-2">
                <span className="field-label block">Valid for</span>
                <div className="flex flex-wrap gap-1.5">
                  {VALID_CHIPS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setValidUntil(addDaysIso(issueDate, days))}
                      className={chip(Boolean(issueDate) && validUntil === addDaysIso(issueDate, days))}
                    >
                      {days} days
                    </button>
                  ))}
                </div>
                <input type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} className="os-input w-full" aria-label="Valid until" />
              </div>

              <div className="space-y-2 md:col-span-2">
                <span className="field-label block">Payment terms</span>
                <div className="flex flex-wrap gap-1.5">
                  {PAYMENT_CHIPS.map((terms) => (
                    <button key={terms.label} type="button" onClick={() => setPaymentTerms(terms.text)} className={chip(paymentTerms.trim() === terms.text)}>
                      {terms.label}
                    </button>
                  ))}
                </div>
                <textarea value={paymentTerms} onChange={(event) => setPaymentTerms(event.target.value)} rows={2} className="os-textarea w-full" aria-label="Payment terms" />
              </div>

              <div className="space-y-2">
                <span className="field-label block">VAT</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {['20', '0'].map((rate) => (
                    <button key={rate} type="button" onClick={() => setVatRate(rate)} className={chip(Number(vatRate) === Number(rate))}>
                      {rate === '0' ? 'No VAT' : `${rate}%`}
                    </button>
                  ))}
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={vatRate}
                    onChange={(event) => setVatRate(event.target.value)}
                    aria-label="VAT rate (%)"
                    className="os-input w-24 text-right tabular-nums"
                  />
                </div>
              </div>

              <label className="space-y-2 md:col-span-2">
                <span className="field-label block">Good to know (shown to the client)</span>
                <textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={3}
                  placeholder="One point per line. Shown on the client page and PDF."
                  className="os-textarea w-full"
                />
              </label>

              <label className="space-y-2 md:col-span-2">
                <span className="field-label block">Internal notes (never shown to the client)</span>
                <textarea
                  value={internalNotes}
                  onChange={(event) => setInternalNotes(event.target.value)}
                  rows={2}
                  placeholder="Budget feasibility, margin, anything private."
                  className="os-textarea w-full border-dashed"
                />
              </label>
            </div>
          </Section>
        </div>

        <aside className="space-y-4 self-start lg:sticky lg:top-6">
          <div className="os-card p-5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-xs font-medium text-[color:var(--text-3)]">{previewTotals.monthly.total > 0 ? 'One-off total' : 'Total'}</p>
              <p className="text-xs text-[color:var(--text-3)]">
                {previewTotals.vat_amount > 0 ? `incl. ${formatMoney(previewTotals.vat_amount)} VAT` : 'No VAT'}
              </p>
            </div>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">{formatMoney(previewTotals.total)}</p>
            {previewTotals.monthly.total > 0 ? (
              <p className="mt-0.5 text-sm font-medium tabular-nums text-[color:var(--text-2)]">
                Plus {formatMoney(previewTotals.monthly.total)} a month by Direct Debit
              </p>
            ) : null}
            {fullTotals.total > previewTotals.total + 0.005 ? (
              <p className="mt-0.5 text-xs text-[color:var(--text-3)]">Up to {formatMoney(fullTotals.total)} with every option</p>
            ) : null}
            {validUntil ? <p className="mt-2 text-sm text-[color:var(--text-2)]">Valid until {formatInvoiceDate(validUntil)}</p> : null}

            {error ? <p className="mt-3 rounded-card bg-[var(--red-dim)] px-3 py-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

            <div className="mt-4 space-y-2">
              {canSend ? (
                <button type="button" onClick={() => void submitQuote('send')} disabled={busy} className="btn btn-primary w-full justify-center">
                  {savingAs === 'send' ? 'Saving…' : 'Save and send'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void submitQuote(initialQuote ? 'edit' : 'draft')}
                disabled={busy}
                className={`btn w-full justify-center ${canSend ? 'btn-ghost' : 'btn-primary'}`}
              >
                {savingAs === 'draft' || savingAs === 'edit' ? 'Saving…' : initialQuote ? 'Save changes' : 'Save as draft'}
              </button>
              {initialQuote && quoteRecord?.enquiry_id ? (
                <button type="button" onClick={() => void refreshFromEnquiry()} disabled={busy} className="btn btn-ghost w-full justify-center">
                  {refreshingFromEnquiry ? 'Refreshing from enquiry…' : 'Refresh from enquiry'}
                </button>
              ) : null}
              {!initialQuote ? (
                <button type="button" onClick={() => void submitQuote('sent')} disabled={busy} className="btn btn-text w-full justify-center">
                  {savingAs === 'sent' ? 'Saving…' : 'Save as sent (sent outside the OS)'}
                </button>
              ) : (
                <Link href={`/quotes/${initialQuote.id}`} className="btn btn-text w-full justify-center">
                  Cancel
                </Link>
              )}
            </div>
            {canSend ? (
              <p className="mt-3 text-xs text-[color:var(--text-3)]">
                Save and send opens the email with the client link and PDF, ready to check and send.
              </p>
            ) : null}
          </div>

          <div className="os-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[color:var(--border)] px-5 py-3">
              <p className="text-xs font-semibold text-[color:var(--text-2)]">Preview</p>
              <p className="text-xs text-[color:var(--text-3)]">What the client sees</p>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-5 text-[13px]">
              <QuoteDocument
                companySettings={companySettings}
                heading
                quote={{
                  number: initialQuote?.quote_number ?? 'Number on save',
                  title,
                  summary: summary.trim() || null,
                  issueDate,
                  validUntil: validUntil || null,
                  timeline: initialQuote?.estimated_timeline ?? null,
                  preparedFor: { name: clientName, contact: contactName },
                  items: previewItems,
                  selectedIds: previewSelected,
                  vatRate: Number(vatRate) || 0,
                  paymentTerms: paymentTerms.trim() || null,
                  notes: notes.trim() || null,
                }}
              />
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
