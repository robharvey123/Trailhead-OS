'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Modal from '@/components/ui/Modal'
import EntityCombobox from '../EntityCombobox'
import { lookUpContact, prepareContactFromThread, saveContactFromThread } from '@/app/(os)/inbox/actions'
import type { ContactDraft, LookupResult, PrepareResult } from '@/lib/crm/contact-from-email'

export type SavedContact = { contact_id: string; contact_name: string; account_id: string | null; account_name: string | null }

type FieldKey = Exclude<keyof ContactDraft, 'email' | 'product_slug' | 'location'>

const FIELDS: Array<{ key: FieldKey; label: string; placeholder?: string; type?: string; wide?: boolean }> = [
  { key: 'name', label: 'Name' },
  { key: 'role', label: 'Job title' },
  { key: 'company', label: 'Company' },
  { key: 'mobile', label: 'Mobile', type: 'tel' },
  { key: 'phone', label: 'Office phone', type: 'tel' },
  { key: 'website', label: 'Website', placeholder: 'https://' },
  { key: 'linkedin_url', label: 'LinkedIn', placeholder: 'https://www.linkedin.com/in/…', wide: true },
  { key: 'address', label: 'Address', wide: true },
  { key: 'company_industry', label: 'Industry' },
  { key: 'company_size', label: 'Company size', placeholder: '1-10, 11-50…' },
]

const SOURCE_LABEL: Record<string, string> = {
  signature: 'from signature',
  ai: 'read from signature',
  leads: 'from Leads',
  header: 'from the email',
  domain: 'from email domain',
  lookup: 'looked up',
}

/**
 * Add to CRM from an email: prefilled from the sender's signature, checked
 * against the CRM, optionally looked up online, saved only when you say so.
 */
export default function ContactFromEmailDialog({
  threadId,
  onClose,
  onSaved,
}: {
  threadId: string
  onClose: () => void
  onSaved: (saved: SavedContact) => void
}) {
  const [prep, setPrep] = useState<PrepareResult | null>(null)
  const [form, setForm] = useState<ContactDraft | null>(null)
  const [sources, setSources] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [lookup, setLookup] = useState<{ busy: boolean; result: LookupResult | null }>({ busy: false, result: null })
  /** 'new' or the id of an existing contact to update. */
  const [target, setTarget] = useState<string>('new')
  /** 'auto' | 'none' | account id | 'pick' */
  const [account, setAccount] = useState<string>('auto')
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null)
  // Fields typed by hand: a lookup never overwrites them. Ref for callbacks, state for render.
  const touched = useRef<Set<string>>(new Set())
  const [edited, setEdited] = useState<Set<string>>(new Set())
  const field = 'os-input w-full rounded-control px-3 py-2 text-sm'

  const runLookup = useCallback(async (current: ContactDraft, currentSources: Record<string, string>) => {
    setLookup({ busy: true, result: null })
    const res = await lookUpContact(threadId, { email: current.email, name: current.name, company: current.company, role: current.role, product_slug: current.product_slug })
    if (res.error !== undefined) {
      setLookup({ busy: false, result: { status: 'failed', error: res.error, found: {}, provider: null } })
      return
    }
    const found = res.lookup.found
    // Fill blanks and guesses; never overwrite your edits or what their signature says.
    const marks: Record<string, string> = {}
    setForm((f) => {
      if (!f) return f
      const next = { ...f }
      for (const [k, v] of Object.entries(found) as Array<[keyof ContactDraft, string | null]>) {
        if (!v || touched.current.has(k)) continue
        const src = currentSources[k]
        const fromEmail = src === 'signature' || src === 'ai' || src === 'header'
        if (!next[k] || (!fromEmail && next[k] !== v)) {
          ;(next as Record<string, unknown>)[k] = v
          marks[k] = 'lookup'
        }
      }
      return next
    })
    setSources((s) => ({ ...s, ...marks }))
    setLookup({ busy: false, result: res.lookup })
  }, [threadId])

  /** Read the email for one person on it; then look them up if they're new. */
  const applyPrep = useCallback((res: Awaited<ReturnType<typeof prepareContactFromThread>>) => {
    touched.current = new Set()
    setEdited(new Set())
    setLookup({ busy: false, result: null })
    setLoading(false)
    if (res.error !== undefined) {
      setError(res.error)
      return
    }
    setError('')
    const p = res.prepared
    const srcs = p.sources as Record<string, string>
    setPrep(p)
    setForm(p.draft)
    setSources(srcs)
    setTarget(p.existingContact?.id ?? 'new')
    setAccount(p.accountMatch?.id ?? (p.isFreeMail || !p.draft.company ? 'none' : 'auto'))
    setPicked(null)
    if (p.lookup.available && !p.lookup.done && !p.existingContact && (p.draft.name || p.draft.company)) void runLookup(p.draft, srcs)
  }, [runLookup])

  // First read: setState only in the promise callback (set-state-in-effect rule).
  useEffect(() => {
    let cancelled = false
    void prepareContactFromThread(threadId, null).then((res) => { if (!cancelled) applyPrep(res) })
    return () => { cancelled = true }
  }, [threadId, applyPrep])

  function switchPerson(email: string) {
    setLoading(true)
    void prepareContactFromThread(threadId, email).then(applyPrep)
  }

  function set<K extends keyof ContactDraft>(k: K, v: ContactDraft[K]) {
    touched.current.add(k)
    setEdited((e) => (e.has(k) ? e : new Set(e).add(k)))
    setForm((f) => (f ? { ...f, [k]: v } : f))
  }

  async function save() {
    if (!form || !prep) return
    if (!form.name?.trim()) { setError('Add a name first'); return }
    if (account === 'pick' && !picked) { setError('Pick an account, or choose another option'); return }
    setSaving(true)
    setError('')
    const res = await saveContactFromThread({
      threadId,
      email: form.email,
      name: form.name.trim(),
      role: form.role,
      company: form.company,
      phone: form.phone,
      mobile: form.mobile,
      website: form.website,
      linkedin_url: form.linkedin_url,
      address: form.address,
      company_size: form.company_size,
      company_industry: form.company_industry,
      product_slug: form.product_slug,
      account: account === 'pick' ? picked!.id : account,
      contact_id: target === 'new' ? null : target,
    })
    setSaving(false)
    if (res.error !== undefined) {
      setError(res.error)
      return
    }
    const existing = [prep.existingContact, ...prep.similarContacts].find((c) => c?.id === res.contact_id)
    onSaved({ contact_id: res.contact_id, contact_name: existing?.name ?? form.name.trim(), account_id: res.account_id, account_name: res.account_name })
  }

  const updating = target !== 'new'
  const lookupLine = lookup.busy
    ? 'Looking them up online (LinkedIn, job title, company)…'
    : lookup.result
      ? lookup.result.status === 'found'
        ? `Found online${lookup.result.provider ? ` via ${lookup.result.provider === 'pdl' ? 'People Data Labs' : lookup.result.provider === 'web' ? 'web search' : 'People Data Labs and web search'}` : ''}. Check the highlighted fields.`
        : lookup.result.status === 'no match'
          ? 'Nothing more found online. The details below are from the email.'
          : lookup.result.status === 'not configured'
            ? 'Online lookup is not set up (needs PDL_API_KEY or ANTHROPIC_API_KEY).'
            : lookup.result.status === 'already in CRM'
              ? 'Already approved in Leads.'
              : `Lookup failed${lookup.result.error ? `: ${lookup.result.error}` : ''}`
      : null

  return (
    <Modal
      open
      onClose={onClose}
      title="Add to CRM"
      closeLabel="Close add to CRM"
      overlayClassName="p-0 min-[560px]:p-4"
      panelClassName="add-crm-panel w-full max-w-2xl max-h-[100dvh] min-[560px]:max-h-[92vh] overflow-y-auto rounded-none min-[560px]:rounded-card border border-[var(--border)] bg-[var(--bg)] p-4 min-[560px]:p-5 shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[var(--text)]">{updating ? 'Update CRM contact' : 'Add to CRM'}</h2>
        <button type="button" onClick={onClose} aria-label="Close add to CRM" className="text-[var(--text-3)] hover:text-[var(--text)]">✕</button>
      </div>
      <p className="mt-1 text-sm text-[var(--text-2)]">
        Filled in from their signature{prep?.aiRead ? ' (read by Claude)' : ''} and the CRM. Check it, then save. This email will be linked to them.
      </p>

      {loading ? (
        <div className="mt-4 space-y-3" aria-busy="true">
          <div className="h-9 animate-pulse rounded-control bg-[var(--surface-2)]" />
          <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-14 animate-pulse rounded-control bg-[var(--surface-2)]" />)}
          </div>
          <p className="text-xs text-[var(--text-3)]">Reading the signature…</p>
        </div>
      ) : !prep || !form ? (
        <p className="mt-4 text-sm text-[var(--red-strong)]">{error || 'Could not read this email.'}</p>
      ) : (
        <div className="mt-4 space-y-4">
          {prep.participants.length > 1 ? (
            <label className="block">
              <span className="field-label block">Person</span>
              <select className={field} value={form.email} onChange={(e) => switchPerson(e.target.value)}>
                {prep.participants.map((p) => (
                  <option key={p.email} value={p.email}>{p.name ? `${p.name} <${p.email}>` : p.email}{p.inbound ? '' : ' (recipient)'}</option>
                ))}
              </select>
            </label>
          ) : null}

          {prep.existingContact ? (
            <div className="rounded-control border border-[var(--amber)] bg-[var(--amber-dim)] p-3 text-sm text-[var(--text)]">
              <strong>{prep.existingContact.name}</strong> is already in the CRM with this email
              {prep.existingContact.company ? ` (${prep.existingContact.company})` : ''}.{' '}
              <Link className="underline" href={`/crm/contacts/${prep.existingContact.id}`} target="_blank">Open</Link>
              <p className="mt-1 text-xs text-[var(--text-2)]">Saving links this email to them and fills any fields that are blank on their record. Nothing is overwritten.</p>
            </div>
          ) : prep.similarContacts.length ? (
            <div className="rounded-control border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm">
              <div className="text-[var(--text)]">Someone with this name is already in the CRM:</div>
              <ul className="mt-2 space-y-1">
                {prep.similarContacts.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="crm-target" checked={target === c.id} onChange={() => setTarget(c.id)} />
                      <span>{c.name}{c.company ? `, ${c.company}` : ''}{c.email ? ` · ${c.email}` : ''}</span>
                      <Link className="text-xs underline text-[var(--text-3)]" href={`/crm/contacts/${c.id}`} target="_blank">open</Link>
                    </label>
                  </li>
                ))}
                <li>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="crm-target" checked={target === 'new'} onChange={() => setTarget('new')} />
                    <span>No, a different person: add new</span>
                  </label>
                </li>
              </ul>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2">
            <label className="block min-[520px]:col-span-2">
              <span className="field-label block">Email</span>
              <input className={`${field} opacity-80`} value={form.email} readOnly />
            </label>
            {FIELDS.map((f) => {
              const src = sources[f.key]
              const fromLookup = src === 'lookup'
              return (
                <label key={f.key} className={`block ${f.wide ? 'min-[520px]:col-span-2' : ''}`}>
                  <span className="field-label flex items-baseline justify-between gap-2">
                    <span>{f.label}{f.key === 'name' ? ' *' : ''}</span>
                    {src && form[f.key] && !edited.has(f.key) ? (
                      <span className={`text-[11px] font-normal ${fromLookup ? 'text-[var(--accent-strong)]' : 'text-[var(--text-3)]'}`}>{SOURCE_LABEL[src] ?? src}</span>
                    ) : null}
                  </span>
                  <input
                    className={`${field} ${fromLookup && !edited.has(f.key) ? 'border-[var(--accent)]!' : ''}`}
                    type={f.type ?? 'text'}
                    value={form[f.key] ?? ''}
                    placeholder={f.placeholder}
                    onChange={(e) => set(f.key, e.target.value || null)}
                    maxLength={300}
                  />
                </label>
              )
            })}
            {prep.products.length ? (
              <label className="block">
                <span className="field-label block">Product</span>
                <select className={field} value={form.product_slug ?? ''} onChange={(e) => set('product_slug', e.target.value || null)}>
                  <option value="">None</option>
                  {prep.products.map((p) => <option key={p.slug} value={p.slug}>{p.label}</option>)}
                </select>
              </label>
            ) : null}
          </div>

          <div>
            <span className="field-label block">Account</span>
            <select className={field} value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
              {prep.accountMatch ? (
                <option value={prep.accountMatch.id}>
                  {prep.accountMatch.name} ({prep.accountMatch.reason === 'thread' ? 'this email is linked to it' : prep.accountMatch.reason === 'domain' ? 'matches their email domain' : 'matches the company name'})
                </option>
              ) : null}
              <option value="auto" disabled={!form.company}>{form.company ? `Find or create "${form.company}"` : 'Find or create from company (add a company first)'}</option>
              <option value="pick">Pick an existing account…</option>
              <option value="none">No account{prep.isFreeMail ? ' (personal email address)' : ''}</option>
            </select>
            {account === 'pick' ? (
              <div className="mt-2">
                <EntityCombobox label="" entity="account" value={picked?.id ?? ''} selectedLabel={picked?.label} placeholder="Search accounts…" onChange={(opt) => setPicked(opt.id ? { id: opt.id, label: opt.label } : null)} />
              </div>
            ) : null}
            {account === 'auto' && form.company ? (
              <p className="mt-1 text-xs text-[var(--text-3)]">Uses an account with the same website or name if there is one, otherwise makes a new prospect.</p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--text-2)]">
            <span aria-live="polite">{lookupLine ?? (prep.lookup.done ? 'Already looked up by Leads.' : prep.lookup.available ? 'Look them up for job title, LinkedIn and company size.' : 'Online lookup is not set up.')}</span>
            {prep.lookup.available ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={lookup.busy || (!form.name && !form.company)} onClick={() => void runLookup(form, sources)}>
                {lookup.busy ? 'Looking up…' : lookup.result || prep.lookup.done ? 'Look up again' : 'Look up online'}
              </button>
            ) : null}
          </div>

          {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
        </div>
      )}

      <div className="sticky -bottom-4 min-[560px]:-bottom-5 -mx-4 -mb-4 min-[560px]:-mx-5 min-[560px]:-mb-5 mt-5 flex justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg)] px-4 pt-3 pb-4 min-[560px]:px-5 min-[560px]:pb-5">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={saving || loading || !form || !form.name?.trim()}>
          {saving ? 'Saving…' : updating ? 'Update and link email' : 'Add to CRM'}
        </button>
      </div>
    </Modal>
  )
}
