'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { createTasksFromMeetingActions, updateMeetingAction } from '@/app/(os)/crm/meetings/actions'

export type ActionRow = {
  id: string
  text: string
  owner_text: string | null
  due_text: string | null
  due_date: string | null
  assignee_person_id: string | null
  status: 'open' | 'created' | 'dismissed'
  task_id: string | null
  taskHref: string | null
}

type Person = { id: string; name: string }

/**
 * The meeting's action items. Open ones can be assigned, dated and ticked,
 * then turned into tasks in one go. Read-only for team seats.
 */
export default function MeetingActionsPanel({
  meetingId,
  actions,
  people,
  readOnly = false,
  filedOn,
  onChanged,
  bare = false,
}: {
  meetingId: string
  actions: ActionRow[]
  people: Person[]
  readOnly?: boolean
  /** Where the tasks will land, shown above the button. */
  filedOn: string | null
  /** Called after an action is saved, for hosts that hold their own copy (the meeting slide-over). */
  onChanged?: () => void
  /** Drop the card frame when sitting inside another panel. */
  bare?: boolean
}) {
  const router = useRouter()
  const open = actions.filter((a) => a.status === 'open')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.map((a) => a.id)))
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, startTransition] = useTransition()
  const [showDismissed, setShowDismissed] = useState(false)
  const nameOf = new Map(people.map((p) => [p.id, p.name]))

  function patch(id: string, p: Parameters<typeof updateMeetingAction>[1]) {
    setError('')
    startTransition(async () => {
      const res = await updateMeetingAction(id, p)
      if (res.error) setError(res.error)
      else {
        onChanged?.()
        router.refresh()
      }
    })
  }

  function create() {
    setError('')
    setNotice('')
    const ids = open.filter((a) => picked.has(a.id)).map((a) => a.id)
    startTransition(async () => {
      const res = await createTasksFromMeetingActions(meetingId, ids)
      if (res.error) setError(res.error)
      else setNotice(`${res.created} task${res.created === 1 ? '' : 's'} created.`)
      onChanged?.()
      router.refresh()
    })
  }

  const shown = actions.filter((a) => showDismissed || a.status !== 'dismissed')
  const dismissedCount = actions.length - actions.filter((a) => a.status !== 'dismissed').length
  const pickedCount = open.filter((a) => picked.has(a.id)).length

  return (
    <div className={bare ? '' : 'os-card p-6'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="os-label">Action items</h2>
          <p className="mt-1 text-xs text-[var(--text-2)]">
            {actions.length === 0
              ? 'No actions were recorded in these notes.'
              : readOnly
                ? 'From the meeting notes.'
                : `Tick the ones to keep, check who owns them, then create the tasks${filedOn ? ` on ${filedOn}` : ''}.`}
          </p>
        </div>
        {dismissedCount > 0 ? (
          <button type="button" onClick={() => setShowDismissed((v) => !v)} className="btn btn-text btn-sm">
            {showDismissed ? 'Hide dismissed' : `Show ${dismissedCount} dismissed`}
          </button>
        ) : null}
      </div>

      {shown.length > 0 ? (
        <ul className="mt-4 divide-y divide-[var(--border)] rounded-card border border-[var(--border)]">
          {shown.map((a) => {
            const isOpen = a.status === 'open'
            return (
              <li key={a.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${a.status === 'dismissed' ? 'opacity-60' : ''}`}>
                {!readOnly && isOpen ? (
                  <input
                    type="checkbox"
                    aria-label={`Include ${a.text}`}
                    checked={picked.has(a.id)}
                    onChange={(e) =>
                      setPicked((prev) => {
                        const next = new Set(prev)
                        if (e.target.checked) next.add(a.id)
                        else next.delete(a.id)
                        return next
                      })
                    }
                    className="h-4 w-4 shrink-0 accent-[var(--blue)]"
                  />
                ) : (
                  <span className="w-4 shrink-0 text-center text-xs text-[var(--text-3)]">{a.status === 'created' ? '✓' : '•'}</span>
                )}
                <div className="min-w-[12rem] flex-1">
                  <p className={`text-sm text-[var(--text)] ${a.status === 'dismissed' ? 'line-through' : ''}`}>{a.text}</p>
                  {a.owner_text || a.due_text ? (
                    <p className="text-[11px] text-[var(--text-3)]">
                      In the notes: {[a.owner_text, a.due_text].filter(Boolean).join(', ')}
                    </p>
                  ) : null}
                </div>

                {isOpen && !readOnly ? (
                  <>
                    <select
                      aria-label="Owner"
                      value={a.assignee_person_id ?? ''}
                      onChange={(e) => patch(a.id, { assigneePersonId: e.target.value || null })}
                      className="os-input w-40 px-2 py-1.5 text-xs"
                    >
                      <option value="">Unassigned</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <input
                      type="date"
                      aria-label="Due date"
                      defaultValue={a.due_date ?? ''}
                      onBlur={(e) => {
                        if ((e.target.value || null) !== a.due_date) patch(a.id, { dueDate: e.target.value || null })
                      }}
                      className="os-input w-36 px-2 py-1.5 text-xs"
                    />
                    <button type="button" onClick={() => patch(a.id, { status: 'dismissed' })} className="btn btn-text btn-sm" disabled={pending}>
                      Dismiss
                    </button>
                  </>
                ) : (
                  <div className="flex items-center gap-3 text-xs text-[var(--text-2)]">
                    {a.assignee_person_id ? <span>{nameOf.get(a.assignee_person_id) ?? 'Assigned'}</span> : null}
                    {a.due_date ? (
                      <span>{new Date(`${a.due_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                    ) : null}
                    {a.status === 'created' ? (
                      a.taskHref ? (
                        <a href={a.taskHref} className="font-medium text-[var(--accent-strong)] hover:underline">Task created</a>
                      ) : (
                        <span className="font-medium text-[var(--green-strong)]">Task created</span>
                      )
                    ) : null}
                    {a.status === 'dismissed' && !readOnly ? (
                      <button type="button" onClick={() => patch(a.id, { status: 'open' })} className="btn btn-text btn-sm">Restore</button>
                    ) : null}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}

      {error ? <p className="mt-3 text-xs text-[var(--red-strong)]">{error}</p> : null}
      {notice ? <p className="mt-3 text-xs text-[var(--green-strong)]">{notice}</p> : null}

      {!readOnly && open.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" disabled={pending || pickedCount === 0} onClick={create} className="btn btn-primary btn-sm">
            {pending ? 'Working…' : `Create ${pickedCount} task${pickedCount === 1 ? '' : 's'}`}
          </button>
          {!filedOn ? (
            <span className="text-xs text-[var(--text-3)]">No project or engagement yet, so they go to each owner&apos;s My tasks.</span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
