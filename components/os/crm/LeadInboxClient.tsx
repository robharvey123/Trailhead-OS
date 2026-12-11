'use client'

import { useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import { linkedInSearchUrl } from '@/lib/leads/detect'
import type { ActionResult, LeadInboxData } from '@/lib/leads/actions-core'
import type { ApproveEdits, DismissScope, LeadCandidate, LeadSource } from '@/lib/leads/service'

type Actions = {
  approve: (id: string, edits: ApproveEdits) => Promise<ActionResult<{ contact_id: string }>>
  dismiss: (id: string, scope: DismissScope, reason: string | null) => Promise<ActionResult>
  restore: (id: string) => Promise<ActionResult>
  reEnrich: (id: string) => Promise<ActionResult<{ status: string }>>
  scanNow: () => Promise<ActionResult<{ added: number; enriched: number }>>
}

const SOURCE_LABEL: Record<LeadSource, string> = {
  enquiry: 'Website enquiry',
  form_email: 'Site form',
  email: 'Email',
  engineer_os: 'Engineer OS signup',
  manual: 'Added by hand',
}

const CONFIDENCE_TONE: Record<string, string> = { high: 'green', medium: 'amber', low: 'grey' }

function when(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const diff = Date.now() - d.getTime()
  if (diff < 60 * 60_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`
  if (diff < 24 * 60 * 60_000) return `${Math.round(diff / 3_600_000)} h ago`
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function initials(name: string | null, email: string) {
  const base = name?.trim() || email
  return base.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·'
}

const hostOf = (url: string | null) => url?.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '') ?? null

function EnrichLine({ lead }: { lead: LeadCandidate }) {
  if (lead.enrich_status === 'pending') return <span className="td-num">Looking them up…</span>
  if (lead.enrich_status === 'skipped') return <span className="td-num">No lookup service set up yet</span>
  if (lead.enrich_status === 'failed') return <span className="td-num text-[color:var(--red-strong)]">Lookup failed: {lead.enrich_error ?? 'unknown error'}</span>
  if (lead.enrich_status === 'no_match') return <span className="td-num">No public profile found</span>
  return (
    <span className="td-num">
      Found via {lead.enrich_provider === 'pdl' ? 'People Data Labs' : lead.enrich_provider === 'web' ? 'web search' : 'People Data Labs and web search'}
      {lead.confidence ? (
        <span className={`tag-chip ${CONFIDENCE_TONE[lead.confidence] ?? 'grey'} ml-2`}>{lead.confidence} confidence</span>
      ) : null}
    </span>
  )
}

function LeadCard({
  lead,
  products,
  accountName,
  actions,
  onDone,
}: {
  lead: LeadCandidate
  products: LeadInboxData['products']
  accountName: string | null
  actions: Actions
  onDone: (id: string, message: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    name: lead.name ?? lead.source_name ?? '',
    job_title: lead.job_title ?? '',
    linkedin_url: lead.linkedin_url ?? '',
    company_name: lead.company_name ?? '',
    company_website: lead.company_website ?? '',
    company_size: lead.company_size ?? '',
    product_slug: lead.product_slug ?? '',
    account: 'auto',
  })
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const product = products.find((p) => p.slug === lead.product_slug)
  const name = lead.name ?? lead.source_name
  const search = linkedInSearchUrl(name, lead.is_free_mail ? lead.source_company : lead.company_name)
  const companyKnown = !!(lead.company_name || form.company_name)
  const accountLine = lead.existing_account_id
    ? `Existing account: ${accountName ?? 'linked'}`
    : companyKnown
      ? `New account: ${form.company_name || lead.company_name}`
      : 'No account (personal email, no company given)'

  function run<T extends object>(fn: () => Promise<ActionResult<T>>, ok: (r: T) => void) {
    setError('')
    start(async () => {
      const r = await fn()
      if (r.ok) ok(r as T)
      else setError(r.error)
    })
  }

  const approve = () =>
    run(
      () =>
        actions.approve(
          lead.id,
          editing
            ? {
                name: form.name,
                job_title: form.job_title,
                linkedin_url: form.linkedin_url,
                company_name: form.company_name,
                company_website: form.company_website,
                company_size: form.company_size,
                product_slug: form.product_slug || null,
                account: form.account,
              }
            : {}
        ),
      () => onDone(lead.id, `${name ?? lead.email} added to the CRM`)
    )

  const dismiss = (scope: DismissScope) =>
    run(() => actions.dismiss(lead.id, scope, scope === 'domain' ? 'Ignore this company' : null), () => onDone(lead.id, `${name ?? lead.email} dismissed`))

  return (
    <article className="os-card p-4" aria-busy={pending}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-[var(--accent-dim)] text-sm font-bold text-[color:var(--accent-strong)]">
          {initials(name, lead.email)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold text-[color:var(--text)]">{name ?? lead.email}</h3>
            <span className="tag-chip accent">{SOURCE_LABEL[lead.source]}</span>
            {product ? <span className="tag-chip green">{product.label}</span> : null}
            {lead.message_count > 1 ? <span className="tag-chip grey">{lead.message_count} messages</span> : null}
          </div>
          <p className="mt-0.5 text-sm text-[color:var(--text-2)]">
            {[lead.job_title, lead.company_name].filter(Boolean).join(' at ') || 'Role and company unknown'}
            {lead.location ? ` · ${lead.location}` : ''}
          </p>
          <p className="td-num mt-0.5 break-all">
            {lead.email} · {when(lead.last_seen_at)}
          </p>
        </div>
      </div>

      {lead.subject || lead.snippet ? (
        <blockquote className="mt-3 rounded-control border-l-2 border-[var(--border-strong,var(--border))] bg-[var(--surface-2)] px-3 py-2 text-sm text-[color:var(--text-2)]">
          {lead.subject ? <div className="font-semibold text-[color:var(--text)]">{lead.subject}</div> : null}
          {lead.snippet ? <div className="line-clamp-3 whitespace-pre-line">{lead.snippet}</div> : null}
        </blockquote>
      ) : null}

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        <div className="flex gap-2">
          <dt className="w-20 flex-shrink-0 text-[color:var(--text-3)]">LinkedIn</dt>
          <dd className="min-w-0 truncate">
            {lead.linkedin_url ? (
              <a href={lead.linkedin_url} target="_blank" rel="noopener noreferrer" className="font-medium text-[color:var(--accent-strong)] hover:underline">
                {lead.linkedin_url.replace('https://www.', '')}
              </a>
            ) : search ? (
              <a href={search} target="_blank" rel="noopener noreferrer" className="text-[color:var(--accent-strong)] hover:underline">
                Search LinkedIn
              </a>
            ) : (
              <span className="text-[color:var(--text-3)]">Not found</span>
            )}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 flex-shrink-0 text-[color:var(--text-3)]">Website</dt>
          <dd className="min-w-0 truncate">
            {lead.company_website ? (
              <a href={lead.company_website} target="_blank" rel="noopener noreferrer" className="text-[color:var(--text)] hover:underline">
                {hostOf(lead.company_website)}
              </a>
            ) : (
              <span className="text-[color:var(--text-3)]">None</span>
            )}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 flex-shrink-0 text-[color:var(--text-3)]">Company</dt>
          <dd className="min-w-0 truncate text-[color:var(--text)]">
            {[lead.company_size ? `${lead.company_size} staff` : null, lead.company_industry].filter(Boolean).join(' · ') || <span className="text-[color:var(--text-3)]">Size unknown</span>}
          </dd>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <dt className="w-20 flex-shrink-0 text-[color:var(--text-3)]">CRM</dt>
          <dd className="min-w-0 text-[color:var(--text)]">
            {lead.existing_contact_id ? 'Update existing contact · ' : 'New contact · '}
            {accountLine}
          </dd>
        </div>
      </dl>
      <div className="mt-2">
        <EnrichLine lead={lead} />
      </div>

      {editing ? (
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-2">
          {(
            [
              ['name', 'Name'],
              ['job_title', 'Role'],
              ['linkedin_url', 'LinkedIn URL'],
              ['company_name', 'Company'],
              ['company_website', 'Website'],
              ['company_size', 'Company size'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block">
              <span className="field-label block">{label}</span>
              <input className="os-input w-full" value={form[k]} onChange={set(k)} />
            </label>
          ))}
          <label className="block">
            <span className="field-label block">Product</span>
            <select className="os-input w-full" value={form.product_slug} onChange={set('product_slug')}>
              <option value="">None (Trailhead)</option>
              {products.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="field-label block">Account</span>
            <select className="os-input w-full" value={form.account} onChange={set('account')}>
              <option value="auto">{lead.existing_account_id ? `Link to ${accountName ?? 'matched account'}` : 'Match or create from company'}</option>
              <option value="none">Don&apos;t link an account</option>
            </select>
          </label>
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={approve}>
          {pending ? 'Working…' : editing ? 'Save and add to CRM' : 'Approve'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setEditing((v) => !v)}>
          {editing ? 'Cancel edit' : 'Edit'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={pending}
          onClick={() => run(() => actions.reEnrich(lead.id), (r) => onDone('', `Lookup: ${(r as { status: string }).status}`))}
        >
          Look up again
        </button>
        <div className="ml-auto flex items-center gap-2">
          {dismissing ? (
            <>
              <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => dismiss('sender')}>
                Not a lead
              </button>
              {!lead.is_free_mail && lead.company_domain ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => dismiss('domain')}>
                  Ignore all of {lead.company_domain}
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDismissing(false)}>
                Back
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setDismissing(true)}>
              Dismiss
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function LeadInboxClient({ data, actions, contactHref }: { data: LeadInboxData; actions: Actions; contactHref: string }) {
  const router = useRouter()
  const [tab, setTab] = useState<'pending' | 'decided'>('pending')
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState('')
  const [scanning, startScan] = useTransition()

  const pending = useMemo(() => data.pending.filter((l) => !gone.has(l.id)), [data.pending, gone])

  const onDone = (id: string, message: string) => {
    if (id) setGone((g) => new Set(g).add(id))
    setToast(message)
    router.refresh()
  }

  const cfg = data.config
  const setupNote = cfg && !cfg.pdl && !cfg.web ? 'No lookup service is set up, so leads arrive without LinkedIn details. Add PDL_API_KEY in Vercel.' : null

  return (
    <div className="thmock space-y-4">
      <PageHeader
        eyebrow="Sell"
        title="Leads"
        count={pending.length}
        description="People who filled in a form or emailed us and are not in the CRM yet. Approve to add them as a contact and account."
        actions={
          cfg ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={scanning}
              onClick={() =>
                startScan(async () => {
                  const r = await actions.scanNow()
                  setToast(r.ok ? `Scan done: ${r.added} new, ${r.enriched} looked up` : r.error)
                  router.refresh()
                })
              }
            >
              {scanning ? 'Scanning…' : 'Scan now'}
            </button>
          ) : null
        }
        tabs={
          <div className="tabbar px-0!">
            <button type="button" className={`tab ${tab === 'pending' ? 'active' : ''}`} onClick={() => setTab('pending')}>
              To review ({pending.length})
            </button>
            <button type="button" className={`tab ${tab === 'decided' ? 'active' : ''}`} onClick={() => setTab('decided')}>
              Recently decided
            </button>
          </div>
        }
      />

      {cfg ? (
        <p className="td-num">
          Lookups: {cfg.pdl ? `People Data Labs ${cfg.pdlUsed ?? 0} of ${cfg.pdlLimit} this month` : 'People Data Labs off'} · {cfg.web ? 'web search on' : 'web search off'}
          {cfg.lastRunAt ? ` · last scan ${when(cfg.lastRunAt)}` : ' · not scanned yet'}
        </p>
      ) : null}
      {setupNote ? <div className="os-card p-3 text-sm text-[color:var(--amber-strong)]">{setupNote}</div> : null}
      {toast ? (
        <div className="os-card flex items-center justify-between p-3 text-sm" role="status">
          <span>{toast}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setToast('')}>
            Close
          </button>
        </div>
      ) : null}

      {tab === 'pending' ? (
        pending.length === 0 ? (
          <div className="os-card">
            <div className="empty">
              <div className="empty-title">All caught up</div>
              New enquiries and emails from people outside the CRM show up here within ten minutes.
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
            {pending.map((lead) => (
              <LeadCard
                key={lead.id}
                lead={lead}
                products={data.products}
                accountName={lead.existing_account_id ? data.accounts[lead.existing_account_id] ?? null : null}
                actions={actions}
                onDone={onDone}
              />
            ))}
          </div>
        )
      ) : (
        <div className="os-card overflow-x-auto p-0">
          {data.decided.length === 0 ? (
            <div className="empty">Nothing decided yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Source</th>
                  <th>Outcome</th>
                  <th>When</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.decided.map((l) => (
                  <tr key={l.id}>
                    <td className="td-name">
                      {l.contact_id ? <Link href={`${contactHref}/${l.contact_id}`}>{l.name ?? l.email}</Link> : l.name ?? l.email}
                      <div className="td-sub">{l.email}</div>
                    </td>
                    <td>{SOURCE_LABEL[l.source]}</td>
                    <td>
                      {l.status === 'approved' ? (
                        <span className="tag-chip green">Added{l.account_id && data.accounts[l.account_id] ? ` to ${data.accounts[l.account_id]}` : ''}</span>
                      ) : (
                        <span className="tag-chip grey">{l.dismiss_reason ?? 'Dismissed'}</span>
                      )}
                    </td>
                    <td className="td-num">{when(l.decided_at)}</td>
                    <td className="text-right">
                      {l.status === 'dismissed' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={async () => {
                            const r = await actions.restore(l.id)
                            setToast(r.ok ? 'Back in the review list' : r.error)
                            router.refresh()
                          }}
                        >
                          Restore
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
