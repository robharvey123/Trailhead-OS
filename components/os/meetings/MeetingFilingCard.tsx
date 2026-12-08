'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveMeetingFiling } from '@/app/(os)/crm/meetings/actions'

export type FilingOption = { id: string; name: string; sub?: string | null }

/**
 * Where a meeting belongs beyond accounts and contacts: engagement, project
 * and area. The area decides which team seats can read it.
 */
export default function MeetingFilingCard({
  meetingId,
  engagementId,
  projectId,
  productSlug,
  filedAt,
  engagements,
  projects,
  products,
}: {
  meetingId: string
  engagementId: string | null
  projectId: string | null
  productSlug: string | null
  filedAt: string | null
  engagements: FilingOption[]
  projects: FilingOption[]
  products: FilingOption[]
}) {
  const router = useRouter()
  const [engagement, setEngagement] = useState(engagementId ?? '')
  const [project, setProject] = useState(projectId ?? '')
  const [product, setProduct] = useState(productSlug ?? '')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const dirty = engagement !== (engagementId ?? '') || project !== (projectId ?? '') || product !== (productSlug ?? '')

  function save(filed?: boolean) {
    setError('')
    startTransition(async () => {
      const res = await saveMeetingFiling(meetingId, {
        engagementId: engagement || null,
        projectId: project || null,
        productSlug: product || null,
        filed,
      })
      if (res.error) setError(res.error)
      else router.refresh()
    })
  }

  const select = 'os-input w-full px-3 py-2 text-sm'

  return (
    <div className="os-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="os-label">Filed under</h2>
          <p className="mt-1 text-xs text-[var(--text-2)]">
            The area decides who on the team can read this meeting. Engagement-only meetings stay with you.
          </p>
        </div>
        {filedAt ? (
          <span className="rounded-pill bg-[var(--green-dim)] px-2.5 py-1 text-[11px] font-medium text-[var(--green-strong)]">Filed</span>
        ) : (
          <span className="rounded-pill bg-[var(--amber-dim)] px-2.5 py-1 text-[11px] font-medium text-[var(--amber-strong)]">Needs filing</span>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className="block">
          <span className="field-label">Engagement</span>
          <select value={engagement} onChange={(e) => setEngagement(e.target.value)} className={`${select} mt-1`}>
            <option value="">None</option>
            {engagements.map((o) => (
              <option key={o.id} value={o.id}>{o.sub ? `${o.sub} · ${o.name}` : o.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Project</span>
          <select value={project} onChange={(e) => setProject(e.target.value)} className={`${select} mt-1`}>
            <option value="">None</option>
            {projects.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Area (team can see)</span>
          <select value={product} onChange={(e) => setProduct(e.target.value)} className={`${select} mt-1`}>
            <option value="">Only me</option>
            {products.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
      </div>

      {error ? <p className="mt-3 text-xs text-[var(--red-strong)]">{error}</p> : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {dirty ? (
          <button type="button" disabled={pending} onClick={() => save(true)} className="btn btn-primary btn-sm">
            {pending ? 'Saving…' : 'Save and mark filed'}
          </button>
        ) : filedAt ? (
          <button type="button" disabled={pending} onClick={() => save(false)} className="btn btn-secondary btn-sm">
            Move back to Needs filing
          </button>
        ) : (
          <button type="button" disabled={pending} onClick={() => save(true)} className="btn btn-primary btn-sm">
            {pending ? 'Saving…' : 'Mark filed'}
          </button>
        )}
      </div>
    </div>
  )
}
