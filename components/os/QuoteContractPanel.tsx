'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import TermsFields, { draftToTerms, termsToDraft, type TermsDraft } from '@/components/contracts/TermsFields'
import { apiFetch } from '@/lib/api-fetch'
import type { ContractKind, ContractTerms } from '@/lib/contracts/types'

export interface QuoteContractData {
  /** False before the contracts SQL is run: the panel explains instead. */
  available: boolean
  templates: { id: string; name: string; kind: ContractKind; defaults: ContractTerms }[]
  templateId: string | null
  terms: Partial<ContractTerms>
  signed: { id: string; number: string; signer: string | null; signedAt: string | null } | null
  hasSignature: boolean
  solicitorReviewed: boolean
}

function when(value: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).format(new Date(value))
}

/** Right-column "Agreement" panel on the quote page: which service agreement the client signs on acceptance. */
export default function QuoteContractPanel({ quoteId, editable, data }: { quoteId: string; editable: boolean; data: QuoteContractData }) {
  const router = useRouter()
  const [templateId, setTemplateId] = useState<string>(data.templateId ?? '')
  const [draft, setDraft] = useState<TermsDraft>(termsToDraft(data.terms))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  if (!data.available) {
    return (
      <div className="os-card p-5">
        <h2 className="text-sm font-semibold text-[color:var(--text)]">Agreement</h2>
        <p className="mt-2 text-sm text-[color:var(--text-2)]">Run the contracts SQL to attach service agreements to proposals.</p>
      </div>
    )
  }

  if (data.signed) {
    return (
      <div className="os-card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[color:var(--text)]">Agreement</h2>
          <span className="status-badge no-dot status-green">Signed</span>
        </div>
        <p className="mt-2 text-sm text-[color:var(--text-2)]">
          {data.signed.number}, signed by {data.signed.signer ?? 'the client'}
          {data.signed.signedAt ? ` on ${when(data.signed.signedAt)}` : ''}.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link href={`/contracts/${data.signed.id}`} className="btn btn-ghost justify-center">
            Open
          </Link>
          <a href={`/api/contracts/${data.signed.id}/pdf`} className="btn btn-ghost justify-center">
            PDF
          </a>
        </div>
      </div>
    )
  }

  const template = data.templates.find((t) => t.id === templateId) ?? null
  const dirty = templateId !== (data.templateId ?? '') || JSON.stringify(draftToTerms(draft)) !== JSON.stringify(draftToTerms(termsToDraft(data.terms)))

  async function save() {
    setSaving(true)
    setError(null)
    try {
      await apiFetch(`/api/quotes/${quoteId}/contract`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template_id: templateId || null, terms: draftToTerms(draft) }),
      })
      setSaved(true)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="os-card p-5">
      <h2 className="text-sm font-semibold text-[color:var(--text)]">Agreement</h2>
      <p className="mt-1 text-xs text-[color:var(--text-3)]">The client signs this when they accept, before any Direct Debit. Your signature is already on it.</p>

      <label className="mt-3 block text-sm">
        <span className="field-label block">Template</span>
        <select
          value={templateId}
          onChange={(e) => {
            setTemplateId(e.target.value)
            setSaved(false)
          }}
          disabled={!editable}
          className="os-input mt-1.5 w-full"
        >
          <option value="">No agreement</option>
          {data.templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      {template ? (
        <div className="mt-3">
          <TermsFields
            kind={template.kind}
            defaults={template.defaults}
            value={draft}
            onChange={(next) => {
              setDraft(next)
              setSaved(false)
            }}
          />
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

      {editable ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={save} disabled={saving || !dirty} className="btn btn-primary justify-center">
            {saving ? 'Saving…' : saved && !dirty ? 'Saved' : 'Save'}
          </button>
          {data.templateId && !dirty ? (
            <a href={`/api/quotes/${quoteId}/contract/preview`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost justify-center">
              Preview PDF
            </a>
          ) : (
            <span />
          )}
        </div>
      ) : null}

      {data.templateId && (!data.hasSignature || !data.solicitorReviewed) ? (
        <ul className="mt-3 space-y-1 text-xs text-[color:var(--amber-strong)]">
          {!data.hasSignature ? (
            <li>
              No signature saved yet, so your typed name is printed. <Link href="/settings/contracts" className="underline">Add it in Settings</Link>.
            </li>
          ) : null}
          {!data.solicitorReviewed ? <li>Templates not yet marked as reviewed by a solicitor.</li> : null}
        </ul>
      ) : null}
    </div>
  )
}
