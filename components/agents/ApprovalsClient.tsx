'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Modal from '@/components/ui/Modal'
import ActionPreview, { EMAIL_TYPES, text } from '@/components/agents/ActionPreview'
import { bulkApproveAgentActions, decideAgentAction } from '@/app/(os)/agents/actions'
import { RISK, relativeTime, timeLeft } from '@/lib/agents/format'
import type { AgentAction } from '@/lib/agents/types'

export type ApprovalItem = Pick<
  AgentAction,
  'id' | 'run_id' | 'agent_id' | 'action_type' | 'risk' | 'title' | 'payload' | 'created_at' | 'expires_at'
> & { agent_name: string; can_decide: boolean }

type Obj = Record<string, unknown>

const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})

/** Fields the edit dialog offers per action type. Others edit the JSON. */
function editableFields(actionType: string): string[] | null {
  if (EMAIL_TYPES.has(actionType)) return ['to', 'cc', 'subject', 'body']
  if (actionType === 'send_campaign') return ['subject', 'body']
  return null
}

/** Top-level keys whose value changed, as plain-text lines. */
function diffLines(before: Obj, after: Obj): Array<{ key: string; from: string; to: string }> {
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
  const cut = (s: string) => (s.length > 160 ? `${s.slice(0, 160)}…` : s)
  return keys
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => ({ key: k, from: cut(text(before[k])), to: cut(text(after[k])) }))
}

function RiskBadge({ risk }: { risk: AgentAction['risk'] }) {
  const r = RISK[risk]
  return <span className={`status-badge whitespace-nowrap ${r.tone}`}>{r.label}</span>
}

export default function ApprovalsClient({ initial }: { initial: ApprovalItem[] }) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [focus, setFocus] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [rejecting, setRejecting] = useState<ApprovalItem | null>(null)
  const [editing, setEditing] = useState<ApprovalItem | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [busy, start] = useTransition()
  const [now, setNow] = useState(() => Date.now())
  const cardRefs = useRef<Record<string, HTMLElement | null>>({})

  // Keep the expiry countdowns honest.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(t)
  }, [])

  // A server refresh with a different set of rows (filters changed) resets the list.
  const initialKey = initial.map((i) => i.id).join(',')
  const [seenKey, setSeenKey] = useState(initialKey)
  if (seenKey !== initialKey) {
    setSeenKey(initialKey)
    setItems(initial)
    setSelected(new Set())
    setFocus(0)
  }

  const removeItems = useCallback((ids: string[]) => {
    setItems((prev) => {
      const next = prev.filter((i) => !ids.includes(i.id))
      setFocus((f) => Math.min(f, Math.max(next.length - 1, 0)))
      return next
    })
    setSelected((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.delete(id))
      return next
    })
  }, [])

  const decide = useCallback(
    (item: ApprovalItem, decision: 'approve' | 'reject', note?: string, edited?: Obj) => {
      start(async () => {
        const res = await decideAgentAction(item.id, decision, note ?? null, edited)
        if (res.ok) {
          toast.success(`${res.message ?? 'Done'}: ${item.title}`)
          removeItems([item.id])
          router.refresh()
        } else {
          toast.error(res.error)
        }
      })
    },
    [removeItems, router]
  )

  const selectedItems = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected])
  const bulkProblem = useMemo(() => {
    if (selectedItems.length === 0) return 'Select actions to approve together'
    if (selectedItems.some((i) => i.risk === 'money')) return 'Money actions are approved one at a time'
    if (new Set(selectedItems.map((i) => i.agent_id)).size > 1) return 'Pick actions from one agent'
    if (new Set(selectedItems.map((i) => i.action_type)).size > 1) return 'Pick one action type'
    return null
  }, [selectedItems])

  function toggle(item: ApprovalItem) {
    if (item.risk === 'money' || !item.can_decide) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(item.id)) next.delete(item.id)
      else next.add(item.id)
      return next
    })
  }

  function bulkApprove() {
    const ids = selectedItems.map((i) => i.id)
    start(async () => {
      const res = await bulkApproveAgentActions(ids)
      setBulkOpen(false)
      if (res.ok) {
        toast.success(res.message ?? `Approved ${ids.length}`)
        removeItems(ids)
      } else {
        toast.error(res.error)
      }
      router.refresh()
    })
  }

  // Keyboard: j/k move, a approve, r reject, e edit. Not while typing or in a dialog.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.closest('input, textarea, select, [contenteditable="true"]') || target.closest('[role="dialog"]'))) return
      if (rejecting || editing || bulkOpen || busy) return
      const item = items[focus]
      if (e.key === 'j') {
        e.preventDefault()
        setFocus((f) => Math.min(f + 1, items.length - 1))
      } else if (e.key === 'k') {
        e.preventDefault()
        setFocus((f) => Math.max(f - 1, 0))
      } else if (item && item.can_decide && e.key === 'a') {
        e.preventDefault()
        decide(item, 'approve')
      } else if (item && item.can_decide && e.key === 'r') {
        e.preventDefault()
        setRejecting(item)
      } else if (item && item.can_decide && e.key === 'e') {
        e.preventDefault()
        setEditing(item)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [items, focus, rejecting, editing, bulkOpen, busy, decide])

  useEffect(() => {
    const item = items[focus]
    if (item) cardRefs.current[item.id]?.scrollIntoView({ block: 'nearest' })
  }, [focus, items])

  if (items.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">
        Nothing waiting for approval.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="hidden text-xs text-[var(--text-3)] md:block">Keys: j and k to move, a approve, r reject, e edit then approve.</p>
        <div className="flex items-center gap-2">
          {selected.size ? <span className="text-sm text-[var(--text-2)]">{selected.size} selected</span> : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!!bulkProblem || busy}
            title={bulkProblem ?? undefined}
            onClick={() => setBulkOpen(true)}
          >
            Bulk approve
          </button>
        </div>
      </div>

      <ul className="space-y-3">
        {items.map((item, index) => {
          const isFocus = index === focus
          return (
            <li
              key={item.id}
              ref={(el) => {
                cardRefs.current[item.id] = el
              }}
              className={`os-card space-y-3 p-4 ${isFocus ? 'ring-2 ring-[var(--accent)]' : ''}`}
              onClick={() => setFocus(index)}
            >
              <div className="flex flex-wrap items-start gap-3">
                {item.risk !== 'money' && item.can_decide ? (
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    aria-label={`Select ${item.title}`}
                    checked={selected.has(item.id)}
                    onChange={() => toggle(item)}
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge risk={item.risk} />
                    <span className="text-xs text-[var(--text-3)]">{item.agent_name}</span>
                    <span className="text-xs text-[var(--text-3)]">· {item.action_type}</span>
                  </div>
                  <h3 className="mt-1 break-words text-base font-semibold text-[var(--text)]">{item.title}</h3>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--text-3)]">
                    <span>Proposed {relativeTime(item.created_at, now).toLowerCase()}</span>
                    <span>Expires in {timeLeft(item.expires_at, now)}</span>
                    <Link href={`/agents/runs/${item.run_id}`} className="text-[var(--accent-strong)]">
                      View run
                    </Link>
                  </div>
                </div>
              </div>

              <ActionPreview actionType={item.action_type} payload={item.payload} />

              {item.can_decide ? (
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRejecting(item)}>
                    Reject
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setEditing(item)}>
                    Edit then approve
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => decide(item, 'approve')}>
                    Approve
                  </button>
                </div>
              ) : (
                <p className="text-right text-xs text-[var(--text-3)]">You are not an approver for this agent.</p>
              )}
            </li>
          )
        })}
      </ul>

      <RejectDialog
        item={rejecting}
        busy={busy}
        onClose={() => setRejecting(null)}
        onReject={(note) => {
          if (rejecting) decide(rejecting, 'reject', note)
          setRejecting(null)
        }}
      />
      <EditDialog
        item={editing}
        busy={busy}
        onClose={() => setEditing(null)}
        onApprove={(edited, note) => {
          if (editing) decide(editing, 'approve', note, edited)
          setEditing(null)
        }}
      />
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title="Bulk approve" overlayClassName="p-4" panelClassName="panel w-full max-w-lg">
        <div className="space-y-4 p-5">
          <h2 className="text-lg font-semibold text-[var(--text)]">
            Approve {selectedItems.length} {selectedItems[0]?.action_type ?? ''} action{selectedItems.length === 1 ? '' : 's'}?
          </h2>
          <p className="text-sm text-[var(--text-2)]">
            From {selectedItems[0]?.agent_name}. {selectedItems.some((i) => i.risk === 'outbound') ? 'These reach other people once the agent carries them out.' : ''}
          </p>
          <ul className="max-h-80 space-y-3 overflow-auto">
            {selectedItems.slice(0, 5).map((i) => (
              <li key={i.id} className="space-y-1.5">
                <div className="text-sm font-semibold text-[var(--text)]">{i.title}</div>
                <ActionPreview actionType={i.action_type} payload={i.payload} />
              </li>
            ))}
          </ul>
          {selectedItems.length > 5 ? <p className="text-xs text-[var(--text-3)]">And {selectedItems.length - 5} more.</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBulkOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || !!bulkProblem} onClick={bulkApprove}>
              Approve {selectedItems.length}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function RejectDialog({ item, busy, onClose, onReject }: { item: ApprovalItem | null; busy: boolean; onClose: () => void; onReject: (note: string) => void }) {
  const [note, setNote] = useState('')
  const [forId, setForId] = useState<string | null>(null)
  if (item && forId !== item.id) {
    setForId(item.id)
    setNote('')
  }
  return (
    <Modal open={!!item} onClose={onClose} title="Reject action" overlayClassName="p-4" panelClassName="panel w-full max-w-md">
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault()
          onReject(note)
        }}
      >
        <h2 className="text-lg font-semibold text-[var(--text)]">Reject this action?</h2>
        <p className="break-words text-sm text-[var(--text-2)]">{item?.title}</p>
        <label className="block">
          <span className="field-label">Note for the agent (optional)</span>
          <textarea className="os-textarea mt-1 w-full" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-danger btn-sm" disabled={busy}>
            Reject
          </button>
        </div>
      </form>
    </Modal>
  )
}

function EditDialog({
  item,
  busy,
  onClose,
  onApprove,
}: {
  item: ApprovalItem | null
  busy: boolean
  onClose: () => void
  onApprove: (edited: Obj, note: string) => void
}) {
  const original = useMemo(() => asObj(item?.payload), [item])
  const fields = item ? editableFields(item.action_type) : null
  const [values, setValues] = useState<Record<string, string>>({})
  const [json, setJson] = useState('')
  const [note, setNote] = useState('')
  const [forId, setForId] = useState<string | null>(null)
  if (item && forId !== item.id) {
    setForId(item.id)
    setNote('')
    setJson(JSON.stringify(original, null, 2))
    setValues(Object.fromEntries((fields ?? []).map((f) => [f, text(original[f])])))
  }

  const { edited, error } = useMemo((): { edited: Obj | null; error: string | null } => {
    if (!item) return { edited: null, error: null }
    if (fields) {
      const next: Obj = { ...original }
      for (const f of fields) {
        const before = original[f]
        const value = values[f] ?? ''
        if (value === text(before)) continue // untouched: keep the original shape
        next[f] = (f === 'to' || f === 'cc') && Array.isArray(before)
          ? value.split(',').map((s) => s.trim()).filter(Boolean)
          : value
      }
      return { edited: next, error: null }
    }
    try {
      const parsed: unknown = JSON.parse(json)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { edited: null, error: 'Must be a JSON object' }
      return { edited: parsed as Obj, error: null }
    } catch {
      return { edited: null, error: 'Not valid JSON' }
    }
  }, [item, fields, original, values, json])

  const changes = edited ? diffLines(original, edited) : []

  return (
    <Modal open={!!item} onClose={onClose} title="Edit then approve" overlayClassName="p-4" panelClassName="panel w-full max-w-2xl">
      <form
        className="max-h-[85vh] space-y-4 overflow-auto p-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (edited && !error) onApprove(edited, note)
        }}
      >
        <h2 className="text-lg font-semibold text-[var(--text)]">Edit then approve</h2>
        <p className="text-xs text-[var(--text-3)]">The agent gets your edited version. Its original proposal is kept as it was.</p>
        {fields ? (
          fields.map((f) => (
            <label key={f} className="block">
              <span className="field-label">{f}</span>
              {f === 'body' ? (
                <textarea className="os-textarea mt-1 w-full" rows={10} value={values[f] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))} />
              ) : (
                <input className="os-input mt-1 w-full" value={values[f] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))} />
              )}
            </label>
          ))
        ) : (
          <label className="block">
            <span className="field-label">Payload (JSON)</span>
            <textarea className="os-textarea mt-1 w-full font-mono text-xs" rows={14} value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
            {error ? <span className="mt-1 block text-xs text-[var(--red-strong)]">{error}</span> : null}
          </label>
        )}

        <div>
          <div className="field-label">Changes</div>
          {changes.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">No changes yet.</p>
          ) : (
            <ul className="mt-1 space-y-2">
              {changes.map((c) => (
                <li key={c.key} className="rounded-card border border-[var(--border)] p-2 text-sm">
                  <div className="text-xs font-semibold text-[var(--text-3)]">{c.key}</div>
                  <div className="whitespace-pre-wrap break-words text-[var(--red-strong)] line-through">{c.from || '(empty)'}</div>
                  <div className="whitespace-pre-wrap break-words text-[var(--green-strong)]">{c.to || '(empty)'}</div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <label className="block">
          <span className="field-label">Note for the agent (optional)</span>
          <textarea className="os-textarea mt-1 w-full" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !edited || !!error || changes.length === 0}>
            Approve edited version
          </button>
        </div>
      </form>
    </Modal>
  )
}
