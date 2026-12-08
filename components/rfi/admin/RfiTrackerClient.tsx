'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import EntityCombobox from '@/components/os/EntityCombobox'
import Builder, { type BuilderSaveState } from '@/components/rfi/admin/Builder'
import PreviewOverlay from '@/components/rfi/admin/PreviewOverlay'
import { Chip, LinkStatePill, ProgressBar, copyText, fmtDate, fmtDateTime, rfiAction, rfiFetch, sendViaWhatsApp } from '@/components/rfi/admin/shared'
import { formatValue } from '@/lib/rfi/export'
import { formatBytes, visibleKeys, type LogicAnswer } from '@/lib/rfi/logic'
import { previewFromBuilder } from '@/lib/rfi/preview'
import type { PublicRfi } from '@/lib/rfi/public'
import type { RfiDetail } from '@/lib/rfi/server'
import type { BuilderItem, RfiEvent, RfiFile, RfiPreset, RfiRequestItem, RfiResponse } from '@/lib/rfi/types'
import { STATE_LABEL } from '@/lib/rfi/types'

const TABS = ['Responses', 'Files', 'Activity', 'Builder'] as const
type Tab = (typeof TABS)[number]

type Filter = 'all' | 'answered' | 'need_help' | 'dont_have' | 'skipped' | 'missing' | 'rework' | 'accepted' | 'to_review'
const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'to_review', label: 'To review' },
  { value: 'answered', label: 'Answered' },
  { value: 'need_help', label: 'Needs help' },
  { value: 'missing', label: 'Missing required' },
  { value: 'dont_have', label: "Don't have" },
  { value: 'skipped', label: 'Skipped' },
  { value: 'rework', label: 'Needs rework' },
  { value: 'accepted', label: 'Accepted' },
]

const EVENT_LABEL: Record<string, string> = {
  created: 'Request created',
  sent: 'Sent to the client',
  opened: 'Client opened the link',
  answer_saved: 'Answer saved',
  file_uploaded: 'File uploaded',
  file_deleted: 'File removed',
  submitted: 'Client sent their answers',
  reopened: 'Reopened for the client',
  reviewed: 'Marked reviewed',
  link_revoked: 'Link revoked',
  link_regenerated: 'New link created',
  reminder_sent: 'Reminder emailed',
}

export default function RfiTrackerClient({ detail, presets, builderItems }: { detail: RfiDetail; presets: RfiPreset[]; builderItems: BuilderItem[] }) {
  const router = useRouter()
  const { request } = detail
  const [tab, setTab] = useState<Tab>(detail.progress.answered > 0 || request.status !== 'draft' ? 'Responses' : 'Builder')
  const [busy, setBusy] = useState<string | null>(null)
  const [freshLink, setFreshLink] = useState<string | null>(null)
  const linkUrl = freshLink ?? detail.link_url

  async function whatsapp() {
    setBusy('send_whatsapp')
    try {
      const result = await sendViaWhatsApp(request.id)
      setFreshLink(result.url)
      toast.success('WhatsApp opened with the message ready. Press send there.')
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That did not work.')
    } finally {
      setBusy(null)
    }
  }

  async function act(action: string, opts: { confirm?: string; success?: string; extra?: Record<string, unknown> } = {}) {
    if (opts.confirm && !window.confirm(opts.confirm)) return
    setBusy(action)
    try {
      const result = await rfiAction<{ link?: { url: string }; request?: { id: string }; sent?: boolean; mailto?: string | null; url?: string }>(request.id, action, opts.extra)
      if (result.link?.url) {
        setFreshLink(result.link.url)
        await copyText(result.link.url, action === 'regenerate_link' ? 'New link created and copied. The old one no longer works.' : 'Link created and copied')
      } else if (action === 'send_email') {
        if (result.sent) toast.success(`Emailed to ${request.recipient_email}`)
        else if (result.mailto) {
          window.location.href = result.mailto
          toast.message('Email is not set up here, so your mail app has opened with the message ready.')
        }
        if (result.url) setFreshLink(result.url)
      } else if (action === 'duplicate' && result.request) {
        toast.success('Duplicated as a draft')
        router.push(`/rfi/${result.request.id}`)
        return
      } else if (opts.success) {
        toast.success(opts.success)
      }
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That did not work.')
    } finally {
      setBusy(null)
    }
  }

  const closed = request.status === 'closed'

  return (
    <div className="space-y-5">
      {/* Link controls and status actions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="os-card flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <LinkStatePill state={freshLink ? 'active' : detail.link_state} />
              {request.token_expires_at && detail.link_state === 'active' ? <span className="text-[color:var(--text-3)]">Expires {fmtDate(request.token_expires_at)}</span> : null}
              {request.first_opened_at ? <span className="text-[color:var(--text-3)]">First opened {fmtDateTime(request.first_opened_at)}</span> : <span className="text-[color:var(--text-3)]">Not opened yet</span>}
            </div>
            <div className="text-sm text-[color:var(--text-2)]">
              {detail.account ? (
                <Link href={`/crm/accounts/${detail.account.id}`} className="hover:underline">
                  {detail.account.name}
                </Link>
              ) : (
                <span>{request.client_name ?? request.recipient_name ?? 'New client'}, no account yet</span>
              )}
              {detail.engagement ? (
                <>
                  {', '}
                  <Link href={`/engagements/${detail.engagement.id}`} className="hover:underline">
                    {detail.engagement.name}
                  </Link>
                </>
              ) : null}
              {detail.project ? (
                <>
                  {', '}
                  <Link href={`/projects/records/${detail.project.id}`} className="hover:underline">
                    {detail.project.name}
                  </Link>
                </>
              ) : null}
            </div>
          </div>
          {!detail.account ? <LinkAccount requestId={request.id} suggestedName={request.client_name ?? ''} /> : null}
          {linkUrl ? (
            <div className="flex flex-wrap items-center gap-2">
              <input readOnly value={linkUrl} className="os-input min-w-0 flex-1 px-3 py-2 font-mono text-xs" aria-label="Client link" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void copyText(linkUrl, 'Link copied')}>
                Copy link
              </button>
            </div>
          ) : detail.link_state === 'active' ? (
            <p className="text-sm text-[color:var(--text-2)]">The link is live but cannot be shown again. Make a new one to copy it (the old one stops working).</p>
          ) : null}
          {!closed ? (
            <div className="flex flex-wrap gap-2">
              {detail.link_state === 'none' && !freshLink ? (
                <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void act('create_link')}>
                  Create link
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy !== null}
                  onClick={() => void act('regenerate_link', { confirm: 'Make a new link? The current one will stop working straight away.' })}
                >
                  New link
                </button>
              )}
              {detail.link_state === 'active' || freshLink ? (
                <>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void act('extend_link', { extra: { days: 30 }, success: 'Link extended by 30 days' })}>
                    Extend 30 days
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy !== null}
                    onClick={() => void act('revoke_link', { confirm: 'Revoke this link? The client will see a "no longer active" page.', success: 'Link revoked' })}
                  >
                    Revoke link
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                title={request.recipient_phone ? `WhatsApp ${request.recipient_phone}` : 'No mobile saved, so WhatsApp will ask you to pick the chat'}
                onClick={() => void whatsapp()}
              >
                {busy === 'send_whatsapp' ? 'Opening' : 'Send on WhatsApp'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null || !request.recipient_email}
                title={request.recipient_email ? `Email ${request.recipient_email}` : 'Add the client email in Builder > Details first'}
                onClick={() => void act('send_email')}
              >
                {busy === 'send_email' ? 'Sending' : 'Email the client'}
              </button>
            </div>
          ) : null}
        </div>

        <div className="os-card flex flex-col gap-3 p-5">
          <ProgressBar done={detail.progress.requiredDone} total={detail.progress.requiredVisible} />
          <p className="text-sm text-[color:var(--text-2)]">
            {detail.progress.answered} of {detail.progress.visible} answered
            {detail.progress.needHelp > 0 ? <strong className="text-amber-700 dark:text-amber-300">, {detail.progress.needHelp} need help</strong> : null}
            {request.submitted_at ? `. Sent ${fmtDateTime(request.submitted_at)}` : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            {request.status === 'submitted' ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void act('mark_reviewed', { success: 'Marked reviewed' })}>
                Mark reviewed
              </button>
            ) : null}
            {['submitted', 'reviewed', 'closed'].includes(request.status) ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void act('reopen', { success: 'Reopened. The client can edit again.' })}>
                Reopen for client
              </button>
            ) : null}
            {!closed ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={() => void act('close', { confirm: 'Close this request? The link stops working.', success: 'Closed' })}
              >
                Close
              </button>
            ) : null}
            <button type="button" className="btn btn-text btn-sm" disabled={busy !== null} onClick={() => void act('duplicate')}>
              Duplicate
            </button>
            <button
              type="button"
              className="btn btn-text btn-sm"
              disabled={busy !== null}
              onClick={() => void act(request.archived_at ? 'unarchive' : 'archive', { success: request.archived_at ? 'Restored' : 'Archived' })}
            >
              {request.archived_at ? 'Restore' : 'Archive'}
            </button>
          </div>
          <ExportButtons requestId={request.id} />
        </div>
      </div>

      <div className="tabs flex flex-wrap gap-1 border-b border-[color:var(--border)]" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
            {t}
            {t === 'Files' && detail.files.length > 0 ? ` (${detail.files.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'Responses' ? <ResponsesTab detail={detail} /> : null}
      {tab === 'Files' ? <FilesTab requestId={request.id} detail={detail} /> : null}
      {tab === 'Activity' ? <ActivityTab events={detail.events} items={detail.items} /> : null}
      {tab === 'Builder' ? <BuilderTab detail={detail} presets={presets} initialItems={builderItems} linkLive={detail.link_state === 'active' || Boolean(freshLink)} /> : null}
    </div>
  )
}

function ExportButtons({ requestId }: { requestId: string }) {
  async function copyMarkdown() {
    try {
      const res = await fetch(`/api/rfi/${requestId}/export?format=md`)
      if (!res.ok) throw new Error()
      await copyText(await res.text(), 'Markdown copied')
    } catch {
      toast.error('Could not build the export.')
    }
  }
  return (
    <div className="flex flex-wrap gap-2 border-t border-[color:var(--border)] pt-3">
      <span className="os-label self-center">Export</span>
      <button type="button" className="btn btn-text btn-sm" onClick={() => void copyMarkdown()}>
        Copy markdown
      </button>
      <a className="btn btn-text btn-sm" href={`/api/rfi/${requestId}/export?format=md`}>
        Markdown
      </a>
      <a className="btn btn-text btn-sm" href={`/api/rfi/${requestId}/export?format=pdf`}>
        PDF
      </a>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Responses                                                           */
/* ------------------------------------------------------------------ */

function ResponsesTab({ detail }: { detail: RfiDetail }) {
  const [filter, setFilter] = useState<Filter>('all')
  // Reviews saved here win over the server copy until the page refreshes.
  const [overrides, setOverrides] = useState<Record<string, RfiRequestItem>>({})
  const items = useMemo(() => detail.items.map((i) => overrides[i.id] ?? i), [detail.items, overrides])

  const byItem = useMemo(() => new Map(detail.responses.map((r) => [r.request_item_id, r])), [detail.responses])
  const filesByItem = useMemo(() => {
    const m = new Map<string, RfiFile[]>()
    for (const f of detail.files) m.set(f.request_item_id, [...(m.get(f.request_item_id) ?? []), f])
    return m
  }, [detail.files])

  const visible = useMemo(() => {
    const answers = new Map<string, LogicAnswer>()
    for (const item of items) {
      const r = byItem.get(item.id)
      if (r) answers.set(item.key, { value: r.value, state: r.state })
      else if ((filesByItem.get(item.id)?.length ?? 0) > 0) answers.set(item.key, { value: null, state: 'answered' })
    }
    return visibleKeys(items, answers)
  }, [items, byItem, filesByItem])

  const missing = new Set(detail.progress.missingRequiredKeys)
  const stateOf = (item: RfiRequestItem) => {
    const r = byItem.get(item.id)
    if (r) return r.state
    return (filesByItem.get(item.id)?.length ?? 0) > 0 ? 'answered' : 'empty'
  }

  const shown = items
    .filter((i) => i.enabled && visible.has(i.key))
    .filter((i) => {
      const s = stateOf(i)
      switch (filter) {
        case 'answered':
          return s === 'answered'
        case 'need_help':
          return s === 'need_help'
        case 'dont_have':
          return s === 'dont_have'
        case 'skipped':
          return s === 'skipped'
        case 'missing':
          return missing.has(i.key)
        case 'rework':
          return i.review_status === 'needs_rework'
        case 'accepted':
          return i.review_status === 'accepted'
        case 'to_review':
          return s !== 'empty' && i.review_status === 'pending'
        default:
          return true
      }
    })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Chip key={f.value} active={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </Chip>
        ))}
      </div>
      {shown.length === 0 ? (
        <div className="os-card px-4 py-10 text-center text-sm text-[color:var(--text-3)]">Nothing in this view.</div>
      ) : (
        <div className="space-y-3">
          {shown.map((item, idx) => {
            const header = idx === 0 || shown[idx - 1].section_title !== item.section_title ? item.section_title : null
            return (
              <div key={item.id}>
                {header ? <h3 className="os-label mb-2 mt-4">{header}</h3> : null}
                <ResponseCard
                  item={item}
                  response={byItem.get(item.id) ?? null}
                  files={filesByItem.get(item.id) ?? []}
                  missing={missing.has(item.key)}
                  onItem={(next) => setOverrides((o) => ({ ...o, [next.id]: next }))}
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ResponseCard({
  item,
  response,
  files,
  missing,
  onItem,
}: {
  item: RfiRequestItem
  response: RfiResponse | null
  files: RfiFile[]
  missing: boolean
  onItem: (item: RfiRequestItem) => void
}) {
  const [reworkOpen, setReworkOpen] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [rework, setRework] = useState(item.review_note ?? '')
  const [note, setNote] = useState(item.private_note ?? '')
  const [saving, setSaving] = useState(false)
  const answer = response ? formatValue(item.type, response.value) : ''
  const state = response?.state ?? (files.length ? 'answered' : 'empty')

  async function save(patch: { review_status?: string; review_note?: string | null; private_note?: string | null }, message: string) {
    setSaving(true)
    try {
      const { item: next } = await rfiFetch<{ item: RfiRequestItem }>(`/api/rfi/${item.request_id}/items/${item.id}`, { method: 'PATCH', json: patch })
      onItem(next)
      toast.success(message)
      setReworkOpen(false)
      setNoteOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  const reviewTone =
    item.review_status === 'accepted'
      ? 'border-l-emerald-500'
      : item.review_status === 'needs_rework'
        ? 'border-l-amber-500'
        : state === 'need_help'
          ? 'border-l-red-500'
          : 'border-l-transparent'

  return (
    <div className={`os-card border-l-4 p-4 ${reviewTone}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-[color:var(--text)]">
            {item.label}
            {item.required ? <span className="ml-2 text-xs font-semibold text-[color:var(--text-3)]">Required</span> : null}
          </p>
          <p className="text-xs text-[color:var(--text-3)]">
            {STATE_LABEL[state]}
            {missing ? ', missing' : ''}
            {item.review_status !== 'pending' ? `, ${item.review_status === 'accepted' ? 'accepted' : 'needs rework'}` : ''}
            {response?.updated_at ? `, ${fmtDateTime(response.updated_at)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={saving || state === 'empty'}
            aria-pressed={item.review_status === 'accepted'}
            onClick={() => void save({ review_status: item.review_status === 'accepted' ? 'pending' : 'accepted' }, item.review_status === 'accepted' ? 'Back to pending' : 'Accepted')}
          >
            {item.review_status === 'accepted' ? 'Accepted ✓' : 'Accept'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => setReworkOpen((o) => !o)}>
            Needs rework
          </button>
          <button type="button" className="btn btn-text btn-sm" disabled={saving} onClick={() => setNoteOpen((o) => !o)}>
            {item.private_note ? 'Edit note' : 'Add note'}
          </button>
        </div>
      </div>

      {answer ? <p className="mt-2 whitespace-pre-wrap text-sm text-[color:var(--text)]">{answer}</p> : null}
      {item.type === 'colours' && response?.value ? (
        <div className="mt-2 flex gap-1.5">
          {((response.value as { colours?: string[] }).colours ?? []).map((c) => (
            <span key={c} className="h-6 w-6 rounded border border-[color:var(--border)]" style={{ background: c }} title={c} />
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[color:var(--text-2)]">
          {files.map((f) => (
            <li key={f.id}>
              {f.original_name} <span className="text-xs text-[color:var(--text-3)]">({formatBytes(f.size_bytes)})</span>
            </li>
          ))}
        </ul>
      ) : null}
      {response?.help_note ? (
        <p className="mt-2 rounded bg-red-50 p-2 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
          <strong>Needs help:</strong> {response.help_note}
        </p>
      ) : state === 'need_help' ? (
        <p className="mt-2 text-sm font-medium text-red-700 dark:text-red-300">Asked for help, no note.</p>
      ) : null}
      {item.review_status === 'needs_rework' && item.review_note && !reworkOpen ? (
        <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <strong>Client sees:</strong> {item.review_note}
        </p>
      ) : null}
      {item.private_note && !noteOpen ? (
        <p className="mt-2 text-sm italic text-[color:var(--text-2)]">
          <strong className="not-italic">Your note:</strong> {item.private_note}
        </p>
      ) : null}

      {reworkOpen ? (
        <div className="mt-3 flex flex-col gap-2">
          <label className="field-label" htmlFor={`rw-${item.id}`}>
            What needs changing? The client sees this.
          </label>
          <textarea id={`rw-${item.id}`} className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={rework} onChange={(e) => setRework(e.target.value)} />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving || !rework.trim()}
              onClick={() => void save({ review_status: 'needs_rework', review_note: rework }, 'Marked as needs rework. The client sees your note.')}
            >
              Save and show the client
            </button>
            {item.review_status === 'needs_rework' ? (
              <button type="button" className="btn btn-text btn-sm" disabled={saving} onClick={() => void save({ review_status: 'pending', review_note: null }, 'Rework note removed')}>
                Remove
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {noteOpen ? (
        <div className="mt-3 flex flex-col gap-2">
          <label className="field-label" htmlFor={`pn-${item.id}`}>
            Private note (never shown to the client)
          </label>
          <textarea id={`pn-${item.id}`} className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void save({ private_note: note }, 'Note saved')}>
              Save note
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

function FilesTab({ requestId, detail }: { requestId: string; detail: RfiDetail }) {
  const [files, setFiles] = useState<Array<RfiFile & { download_url: string | null }> | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    rfiFetch<{ files: Array<RfiFile & { download_url: string | null }> }>(`/api/rfi/${requestId}/files`)
      .then((data) => alive && setFiles(data.files))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'Could not load the files.'))
    return () => {
      alive = false
    }
  }, [requestId])

  const itemById = new Map(detail.items.map((i) => [i.id, i]))
  if (detail.files.length === 0) return <div className="os-card px-4 py-10 text-center text-sm text-[color:var(--text-3)]">No files uploaded yet.</div>

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-[color:var(--text-2)]">
          {detail.files.length} files, {formatBytes(detail.files.reduce((s, f) => s + Number(f.size_bytes), 0))}
        </p>
        <a href={`/api/rfi/${requestId}/files?zip=1`} className="btn btn-primary btn-sm">
          Download all as zip
        </a>
      </div>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="os-card overflow-x-auto p-4">
        <table className="min-w-full text-sm">
          <thead className="text-left">
            <tr>
              <th className="os-label pb-2 pr-4">File</th>
              <th className="os-label pb-2 pr-4">Question</th>
              <th className="os-label pb-2 pr-4">Size</th>
              <th className="os-label pb-2">Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {(files ?? detail.files.map((f) => ({ ...f, download_url: null }))).map((f) => (
              <tr key={f.id} className="border-t border-[color:var(--border)]">
                <td className="py-2 pr-4">
                  {f.download_url ? (
                    <a href={f.download_url} className="text-[color:var(--accent-strong)] hover:underline" target="_blank" rel="noreferrer">
                      {f.original_name}
                    </a>
                  ) : (
                    f.original_name
                  )}
                </td>
                <td className="py-2 pr-4 text-[color:var(--text-2)]">{itemById.get(f.request_item_id)?.label ?? '-'}</td>
                <td className="py-2 pr-4 text-[color:var(--text-2)]">{formatBytes(Number(f.size_bytes))}</td>
                <td className="py-2 text-[color:var(--text-2)]">{fmtDateTime(f.uploaded_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Activity                                                            */
/* ------------------------------------------------------------------ */

function ActivityTab({ events, items }: { events: RfiEvent[]; items: RfiRequestItem[] }) {
  const itemLabel = new Map(items.map((i) => [i.id, i.label]))
  if (events.length === 0) return <div className="os-card px-4 py-10 text-center text-sm text-[color:var(--text-3)]">No activity yet.</div>
  return (
    <ol className="os-card divide-y divide-[color:var(--border)]">
      {[...events]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((e) => {
          const meta = e.meta ?? {}
          const label = typeof meta.item_id === 'string' ? itemLabel.get(meta.item_id) : typeof meta.label === 'string' ? meta.label : null
          const extra = [label, typeof meta.file_name === 'string' ? meta.file_name : null, meta.by === 'whatsapp' ? 'on WhatsApp' : null, typeof meta.to === 'string' ? meta.to : null, typeof meta.state === 'string' ? meta.state.replace('_', ' ') : null]
            .filter(Boolean)
            .join(', ')
          return (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="text-[color:var(--text)]">
                {EVENT_LABEL[e.type] ?? e.type}
                {extra ? <span className="text-[color:var(--text-2)]">: {extra}</span> : null}
              </span>
              <span className="text-[color:var(--text-3)]">{fmtDateTime(e.created_at)}</span>
            </li>
          )
        })}
    </ol>
  )
}

/* ------------------------------------------------------------------ */
/* Builder (autosave)                                                  */
/* ------------------------------------------------------------------ */

function BuilderTab({ detail, presets, initialItems, linkLive }: { detail: RfiDetail; presets: RfiPreset[]; initialItems: BuilderItem[]; linkLive: boolean }) {
  const router = useRouter()
  const [items, setItems] = useState(initialItems)
  const [presetKey, setPresetKey] = useState<string | null>(detail.request.preset_key)
  const [saveState, setSaveState] = useState<BuilderSaveState>('idle')
  const [preview, setPreview] = useState<PublicRfi | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(items)
  const live = linkLive && ['sent', 'in_progress', 'submitted'].includes(detail.request.status)

  const persist = useCallback(async () => {
    timer.current = null
    setSaveState('saving')
    try {
      const { items: saved } = await rfiFetch<{ items: RfiRequestItem[] }>(`/api/rfi/${detail.request.id}/items`, { method: 'PUT', json: { items: latest.current } })
      // New rows get their ids back so the next save updates rather than inserts.
      const idByKey = new Map(saved.map((i) => [i.key, i.id]))
      setItems((list) => list.map((i) => (i.id ? i : { ...i, id: idByKey.get(i.key) ?? null })))
      setSaveState('saved')
    } catch (error) {
      setSaveState('error')
      toast.error(error instanceof Error ? error.message : 'Could not save the checklist.')
    }
  }, [detail.request.id])

  function change(next: BuilderItem[]) {
    setItems(next)
    latest.current = next
    setSaveState('saving')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void persist(), 700)
  }

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
        void persist().then(() => router.refresh())
      } else {
        router.refresh()
      }
    },
    // Save anything pending when leaving the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  async function loadPreset(key: string) {
    if (!key) return
    if (!window.confirm('Reset every switch to this preset? Answered items are kept, switched off if the preset turns them off.')) return
    try {
      const data = await rfiFetch<{ builder_items: BuilderItem[] }>(`/api/rfi/library?preset=${encodeURIComponent(key)}`)
      const existing = new Map(items.map((i) => [i.key, i]))
      const merged = data.builder_items.map((b) => {
        const had = existing.get(b.key)
        return had ? { ...b, id: had.id, has_answer: had.has_answer } : b
      })
      // Answered custom items stay, switched off.
      for (const i of items) if (!merged.some((m) => m.key === i.key) && i.has_answer) merged.push({ ...i, enabled: false, required: false })
      setPresetKey(key)
      change(merged)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load that preset.')
    }
  }

  const r = detail.request
  return (
    <>
      <Builder
        presets={presets}
        presetKey={presetKey}
        items={items}
        onChange={change}
        onPresetChange={(k) => void loadPreset(k)}
        live={live}
        saveState={saveState}
        onPreview={() =>
          setPreview(
            previewFromBuilder(
              {
                title: r.title,
                intro_message: r.intro_message,
                from_name: r.from_name,
                from_phone: r.from_phone,
                from_email: r.from_email,
                recipient_name: r.recipient_name,
                due_date: r.due_date,
                strict_required: r.strict_required,
              },
              items
            )
          )
        }
      />
      <DetailsForm detail={detail} />
      <PreviewOverlay rfi={preview} onClose={() => setPreview(null)} />
    </>
  )
}

function DetailsForm({ detail }: { detail: RfiDetail }) {
  const router = useRouter()
  const r = detail.request
  const [form, setForm] = useState({
    title: r.title,
    recipient_name: r.recipient_name ?? '',
    recipient_email: r.recipient_email ?? '',
    recipient_phone: r.recipient_phone ?? '',
    approver_name: r.approver_name ?? '',
    approver_email: r.approver_email ?? '',
    due_date: r.due_date ?? '',
    intro_message: r.intro_message ?? '',
    from_name: r.from_name,
    from_email: r.from_email,
    from_phone: r.from_phone,
    reminders_enabled: r.reminders_enabled,
    reminder_after_days: r.reminder_after_days,
    strict_required: r.strict_required,
  })
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  async function save() {
    setSaving(true)
    try {
      await rfiFetch(`/api/rfi/${r.id}`, {
        method: 'PATCH',
        json: {
          ...form,
          recipient_name: form.recipient_name.trim() || null,
          recipient_email: form.recipient_email.trim() || null,
          recipient_phone: form.recipient_phone.trim() || null,
          approver_name: form.approver_name.trim() || null,
          approver_email: form.approver_email.trim() || null,
          due_date: form.due_date || null,
          intro_message: form.intro_message.trim() || null,
        },
      })
      toast.success('Details saved')
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the details.')
    } finally {
      setSaving(false)
    }
  }

  const text = (k: 'title' | 'recipient_name' | 'recipient_email' | 'recipient_phone' | 'approver_name' | 'approver_email' | 'from_name' | 'from_email' | 'from_phone', label: string, type = 'text') => (
    <label className="flex flex-col">
      <span className="field-label">{label}</span>
      <input className="os-input px-3 py-2 text-sm" type={type} value={form[k]} onChange={(e) => set(k, e.target.value)} />
    </label>
  )

  return (
    <details className="os-card mt-4 p-5">
      <summary className="cursor-pointer font-semibold text-[color:var(--text)]">Details, message and reminders</summary>
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {text('title', 'Title')}
        <label className="flex flex-col">
          <span className="field-label">Due date</span>
          <input className="os-input px-3 py-2 text-sm" type="date" value={form.due_date} onChange={(e) => set('due_date', e.target.value)} />
        </label>
        {text('recipient_name', 'Client name')}
        {text('recipient_email', 'Client email', 'email')}
        {text('recipient_phone', 'Client mobile (for WhatsApp)', 'tel')}
        {text('approver_name', 'Approver name')}
        {text('approver_email', 'Approver email', 'email')}
        {text('from_name', 'From name')}
        {text('from_email', 'From email', 'email')}
        {text('from_phone', 'From phone')}
        <label className="flex flex-col md:col-span-2">
          <span className="field-label">Message the client sees first</span>
          <textarea className="os-textarea min-h-[140px] px-3 py-2 text-sm" value={form.intro_message} onChange={(e) => set('intro_message', e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.reminders_enabled} onChange={(e) => set('reminders_enabled', e.target.checked)} />
          Reminders, after
          <input
            className="os-input w-16 px-2 py-1 text-sm"
            type="number"
            min={1}
            max={60}
            value={form.reminder_after_days}
            onChange={(e) => set('reminder_after_days', Math.max(1, Math.min(60, Number(e.target.value) || 3)))}
          />
          quiet days ({r.reminders_sent} of 3 sent)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.strict_required} onChange={(e) => set('strict_required', e.target.checked)} />
          Strict: required items must be done before sending
        </label>
      </div>
      <div className="mt-4">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving' : 'Save details'}
        </button>
      </div>
    </details>
  )
}

/** First-contact requests: link (or create) the account once the client is real. */
function LinkAccount({ requestId, suggestedName }: { requestId: string; suggestedName: string }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  async function link(id: string, name: string) {
    if (!id) return
    setSaving(true)
    try {
      await rfiFetch(`/api/rfi/${requestId}`, { method: 'PATCH', json: { account_id: id } })
      toast.success(`Linked to ${name}`)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not link the account.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="rounded-card border border-dashed border-[color:var(--border)] p-3" aria-busy={saving}>
      <EntityCombobox
        label="Link to an account"
        entity="account"
        value=""
        placeholder={suggestedName ? `Search, or type "${suggestedName}" to create it` : 'Search, or type a name to create one'}
        onChange={(o) => void link(o.id, o.label)}
      />
      <p className="mt-1 text-xs text-[color:var(--text-3)]">Linking adds touchpoints to the account and shows this request on its page.</p>
    </div>
  )
}
