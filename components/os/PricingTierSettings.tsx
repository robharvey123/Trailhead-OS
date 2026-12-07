'use client'

import { useMemo, useState } from 'react'
import type { PricingTier } from '@/lib/types'

type DraftTier = {
  id: string
  name: string
  description: string
  hourly_rate: string
  day_rate: string
  monthly_retainer: string
  hosting_maintenance: string
  fixed_fee_margin: string
  is_default: boolean
}

function toDraft(tier: PricingTier): DraftTier {
  return {
    id: tier.id,
    name: tier.name,
    description: tier.description ?? '',
    hourly_rate: String(tier.hourly_rate),
    day_rate: String(tier.day_rate),
    monthly_retainer: String(tier.monthly_retainer),
    hosting_maintenance: String(tier.hosting_maintenance),
    fixed_fee_margin: String(tier.fixed_fee_margin),
    is_default: tier.is_default,
  }
}

function CurrencyField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="block">
      <span className="field-label block whitespace-nowrap">{label}</span>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[color:var(--text-3)]">
          £
        </span>
        <input
          type="number"
          min="0"
          step="0.01"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="os-input w-full pl-7!"
        />
      </div>
    </label>
  )
}

export default function PricingTierSettings({
  pricingTiers,
}: {
  pricingTiers: PricingTier[]
}) {
  const [drafts, setDrafts] = useState<Record<string, DraftTier>>(
    Object.fromEntries(pricingTiers.map((tier) => [tier.id, toDraft(tier)]))
  )
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [errorById, setErrorById] = useState<Record<string, string | null>>({})

  const orderedDrafts = useMemo(
    () => pricingTiers.map((tier) => drafts[tier.id]).filter(Boolean),
    [drafts, pricingTiers]
  )

  function updateDraft(id: string, patch: Partial<DraftTier>) {
    setDrafts((current) => ({
      ...current,
      [id]: {
        ...current[id],
        ...patch,
      },
    }))
  }

  function markDefaultTier(id: string) {
    setDrafts((current) =>
      Object.fromEntries(
        Object.entries(current).map(([entryId, draft]) => [
          entryId,
          {
            ...draft,
            is_default: entryId === id,
          },
        ])
      )
    )
  }

  async function saveTier(id: string) {
    const draft = drafts[id]
    setSavingId(id)
    setSavedId(null)
    setErrorById((current) => ({ ...current, [id]: null }))

    try {
      const response = await fetch(`/api/pricing-tiers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: draft.description,
          hourly_rate: Number(draft.hourly_rate),
          day_rate: Number(draft.day_rate),
          monthly_retainer: Number(draft.monthly_retainer),
          hosting_maintenance: Number(draft.hosting_maintenance),
          fixed_fee_margin: Number(draft.fixed_fee_margin),
          is_default: draft.is_default,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save pricing tier')
      }

      const savedTier = data.pricing_tier as PricingTier

      setDrafts((current) =>
        Object.fromEntries(
          Object.entries(current).map(([entryId, existingDraft]) => [
            entryId,
            entryId === savedTier.id
              ? toDraft(savedTier)
              : {
                  ...existingDraft,
                  is_default: savedTier.is_default ? false : existingDraft.is_default,
                },
          ])
        )
      )

      setSavedId(id)
      window.setTimeout(() => {
        setSavedId((current) => (current === id ? null : current))
      }, 2000)
    } catch (saveError) {
      setErrorById((current) => ({
        ...current,
        [id]: saveError instanceof Error ? saveError.message : 'Failed to save pricing tier',
      }))
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="grid gap-4">
        {orderedDrafts.map((tier) => (
          <div
            key={tier.id}
            className="os-card-muted p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-[color:var(--text)]">{tier.name}</p>
                {tier.is_default ? <span className="status-badge no-dot status-green">Default</span> : null}
              </div>
              <div className="flex items-center gap-3">
                {tier.is_default ? null : (
                  <label className="flex items-center gap-2 text-xs text-[color:var(--text-2)]">
                    <input
                      type="radio"
                      name="default_pricing_tier"
                      checked={tier.is_default}
                      onChange={() => markDefaultTier(tier.id)}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    Make default
                  </label>
                )}
                {savedId === tier.id ? <span className="text-xs text-[color:var(--green-strong)]">Saved</span> : null}
                <button type="button" onClick={() => saveTier(tier.id)} disabled={savingId !== null} className="btn btn-secondary btn-sm">
                  {savingId === tier.id ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))]">
              <label className="col-span-2 block sm:col-span-3 lg:col-span-1">
                <span className="field-label block">Description</span>
                <input
                  value={tier.description}
                  onChange={(event) => updateDraft(tier.id, { description: event.target.value })}
                  className="os-input mt-1.5 block w-full"
                />
              </label>
              <CurrencyField label="Hourly" value={tier.hourly_rate} onChange={(value) => updateDraft(tier.id, { hourly_rate: value })} />
              <CurrencyField label="Day" value={tier.day_rate} onChange={(value) => updateDraft(tier.id, { day_rate: value })} />
              <CurrencyField label="Retainer / mo" value={tier.monthly_retainer} onChange={(value) => updateDraft(tier.id, { monthly_retainer: value })} />
              <CurrencyField label="Hosting / mo" value={tier.hosting_maintenance} onChange={(value) => updateDraft(tier.id, { hosting_maintenance: value })} />
              <label className="block">
                <span className="field-label block whitespace-nowrap">Margin</span>
                <span className="relative mt-1.5 block">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={tier.fixed_fee_margin}
                    onChange={(event) => updateDraft(tier.id, { fixed_fee_margin: event.target.value })}
                    className="os-input w-full pr-7!"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-[color:var(--text-3)]">%</span>
                </span>
              </label>
            </div>

            {errorById[tier.id] ? (
              <p className="mt-3 text-sm text-[color:var(--red-strong)]">{errorById[tier.id]}</p>
            ) : null}

          </div>
        ))}
    </div>
  )
}
