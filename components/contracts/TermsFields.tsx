'use client'

import type { ContractKind, ContractTerms } from '@/lib/contracts/types'

/**
 * The term knobs for one agreement. Empty means "use the template default",
 * shown as the placeholder. Hosting adds availability and response targets.
 */
export type TermsDraft = Partial<Record<keyof ContractTerms, string>>

export function termsToDraft(terms: Partial<ContractTerms> | null | undefined): TermsDraft {
  const out: TermsDraft = {}
  if (!terms) return out
  for (const [key, value] of Object.entries(terms)) {
    if (value !== null && value !== undefined) out[key as keyof ContractTerms] = String(value)
  }
  return out
}

/** Only the fields that differ from blank, as numbers (and the start date as text). */
export function draftToTerms(draft: TermsDraft): Partial<ContractTerms> {
  const out: Partial<ContractTerms> = {}
  for (const [key, raw] of Object.entries(draft)) {
    const value = (raw ?? '').trim()
    if (!value) continue
    if (key === 'start_date') out.start_date = value
    else {
      const n = Number(value)
      if (Number.isFinite(n)) (out as Record<string, number>)[key] = n
    }
  }
  return out
}

export default function TermsFields({
  kind,
  defaults,
  value,
  onChange,
}: {
  kind: ContractKind
  defaults: ContractTerms
  value: TermsDraft
  onChange: (next: TermsDraft) => void
}) {
  const set = (key: keyof ContractTerms) => (event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [key]: event.target.value })
  const num = (key: keyof ContractTerms, label: string, hint: string, step = 1) => (
    <label className="block text-sm">
      <span className="field-label block">{label}</span>
      <input
        type="number"
        min={0}
        step={step}
        inputMode="decimal"
        value={value[key] ?? ''}
        placeholder={String(defaults[key] ?? '')}
        onChange={set(key)}
        className="os-input mt-1.5 w-full"
      />
      <span className="mt-1 block text-xs text-[color:var(--text-3)]">{hint}</span>
    </label>
  )
  return (
    <div className="grid grid-cols-2 gap-3">
      {num('initial_term_months', 'Minimum term (months)', '0 = rolling monthly')}
      {num('notice_days', 'Notice (days)', 'To end after any minimum term')}
      {kind === 'hosting' ? num('uptime_percent', 'Uptime target (%)', 'Monthly availability', 0.01) : null}
      {kind === 'hosting' || kind === 'seo' ? num('response_hours', 'Support response (hours)', 'Working hours') : null}
      {num('liability_months', 'Liability cap (months of fees)', 'Each side')}
      <label className="block text-sm">
        <span className="field-label block">Start date</span>
        <input type="date" value={value.start_date ?? ''} onChange={set('start_date')} className="os-input mt-1.5 w-full" />
        <span className="mt-1 block text-xs text-[color:var(--text-3)]">Blank = on signature</span>
      </label>
    </div>
  )
}
