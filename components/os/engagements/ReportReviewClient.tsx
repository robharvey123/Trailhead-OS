'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import type { Narrative } from '@/lib/reports/narrative'
import type { EngagementPeriodSpine } from '@/lib/reports/period-spine'
import {
  saveNarrativeAction,
  regenerateFullAction,
  setRecipientsAction,
  sendReportAction,
  setReportItemHiddenAction,
  setTimeWordingAction,
  copyNotesToWordingAction,
} from '@/app/(os)/engagements/[id]/reports/actions'
import PageHeader from '@/components/ui/PageHeader'
import { shortRange } from '@/lib/reports/format'

const KIND_LABEL: Record<string, string> = { weekly_client: 'Weekly report', monthly_client: 'Monthly report', weekly_internal: 'Internal report' }
const TOUCH_LABEL: Record<string, string> = { call: 'Call', email: 'Email', message: 'Message', meeting: 'Meeting' }

function hrs(n: number | null | undefined): string {
  if (n == null) return '-'
  const r = Math.round(n * 10) / 10
  return `${r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)}h`
}
function day(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}
function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function RailCard({ title, aside, children, id }: { title: string; aside?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="os-card scroll-mt-24 p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="os-label">{title}</h2>
        {aside ? <span className="text-xs text-[var(--text-3)]">{aside}</span> : null}
      </div>
      {children}
    </section>
  )
}

type Item = { key: string; text: string; meta: string }

export default function ReportReviewClient(props: {
  engagementId: string
  engagementName: string
  reportId: string
  kind: string
  status: 'draft' | 'sent' | 'archived'
  narrativeError?: string | null
  periodStart: string
  periodEnd: string
  narrative: Narrative
  spine: EngagementPeriodSpine | null
  timeNotes: Record<string, string>
  updatedAt: string
  pdfUrl: string | null
  xlsxUrl: string | null
  recipients: string[]
  suggested: { name: string; email: string }[]
  sentAt: string | null
  sentByName: string | null
}) {
  const router = useRouter()
  const readOnly = props.status !== 'draft'
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const [flash, setFlash] = useState('')

  const [exec, setExec] = useState(props.narrative.executive_summary)
  const [hoursNote, setHoursNote] = useState(props.narrative.hours_commentary)
  const [outlook, setOutlook] = useState(props.narrative.outlook)
  const [risks, setRisks] = useState(props.narrative.risks_commentary)
  const proseDirty =
    exec !== props.narrative.executive_summary || hoursNote !== props.narrative.hours_commentary ||
    outlook !== props.narrative.outlook || risks !== props.narrative.risks_commentary

  const [recipients, setRecipients] = useState<string[]>(props.recipients)
  const [recipientInput, setRecipientInput] = useState('')
  const [hidden, setHidden] = useState<Set<string>>(new Set(props.spine?.hidden ?? []))
  const [wording, setWording] = useState<Record<string, string>>({})

  function run(fn: () => Promise<{ error?: string }>, done?: string) {
    setError('')
    startTransition(async () => {
      const res = await fn()
      if (res?.error) setError(res.error)
      else {
        if (done) { setFlash(done); setTimeout(() => setFlash(''), 2500) }
        router.refresh()
      }
    })
  }

  const saveProse = () =>
    run(() => saveNarrativeAction(props.reportId, {
      executive_summary: exec.trim(), hours_commentary: hoursNote.trim(), outlook: outlook.trim(), risks_commentary: risks.trim(),
    }), 'Summary saved')
  const rebuild = () => run(() => regenerateFullAction(props.reportId), 'Report rebuilt')
  function saveRecipients(list: string[]) { setRecipients(list); run(() => setRecipientsAction(props.reportId, list)) }
  function addRecipient(email: string) {
    const e = email.trim().toLowerCase()
    if (!e || recipients.includes(e)) return
    saveRecipients([...recipients, e]); setRecipientInput('')
  }
  function send() {
    if (!recipients.length) return
    if (proseDirty && !confirm('You have unsaved changes to the summary. Send without them?')) return
    if (!confirm(`Send this report to ${recipients.join(', ')}? This cannot be undone.`)) return
    run(() => sendReportAction(props.reportId), 'Report sent')
  }
  function toggle(key: string) {
    const next = new Set(hidden)
    const hide = !next.has(key)
    if (hide) next.add(key)
    else next.delete(key)
    setHidden(next)
    run(() => setReportItemHiddenAction(props.reportId, key, hide))
  }
  function saveWording(key: string) {
    const text = (wording[key] ?? '').trim()
    if (!text) return
    run(() => setTimeWordingAction(props.reportId, key, text), 'Wording saved')
  }

  const s = props.spine
  const touch = s?.touchpoints ?? []
  const timeLog = s?.time_log ?? []
  const unworded = timeLog.filter((t) => !t.description)
  const visible = (k?: string) => !k || !hidden.has(k)

  const groups: Array<{ head: string; items: Item[] }> = s
    ? [
        { head: 'Completed', items: s.completed.map((t) => ({ key: t.key ?? '', text: t.description || t.title, meta: day(t.completed_at) })) },
        { head: 'In progress', items: s.in_progress.map((t) => ({ key: t.key ?? '', text: t.description || t.title, meta: t.due_date ? `due ${day(t.due_date)}` : '' })) },
        { head: 'Added to the plan', items: (s.added ?? []).map((t) => ({ key: t.key ?? '', text: t.description || t.title, meta: day(t.created_at) })) },
        { head: 'Carried over', items: s.slipped.map((t) => ({ key: t.key ?? '', text: t.description || t.title, meta: t.due_date ? `was due ${day(t.due_date)}` : '' })) },
        { head: 'Coming up next', items: s.scheduled_next.map((t) => ({ key: t.key ?? '', text: t.description || t.title, meta: t.due_date ? `due ${day(t.due_date)}` : '' })) },
        { head: 'Meetings', items: s.meetings.map((m) => ({ key: m.key ?? '', text: m.title, meta: day(m.date) })) },
        {
          head: 'Calls and emails',
          items: touch.map((t) => ({ key: t.key, text: `${TOUCH_LABEL[t.type] ?? t.type}: ${t.subject}${t.with ? ` (${t.with})` : ''}`, meta: day(t.date) })),
        },
      ].filter((g) => g.items.length)
    : []
  const totalItems = groups.reduce((n, g) => n + g.items.length, 0)
  const shownItems = groups.reduce((n, g) => n + g.items.filter((i) => visible(i.key)).length, 0)

  const tasksDone = s ? s.completed.filter((t) => visible(t.key)).length : 0
  const contactCount = s ? s.meetings.filter((m) => visible(m.key)).length + touch.filter((t) => visible(t.key)).length : 0
  const singleMonth = s?.hours.months.length === 1 ? s.hours.months[0] : null

  const textarea = 'os-textarea mt-1.5 w-full resize-y text-sm'

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: `/engagements/${props.engagementId}/reports`, label: 'Client reports' }}
        eyebrow={props.engagementName}
        title={`${KIND_LABEL[props.kind] ?? 'Report'}, ${shortRange(props.periodStart, props.periodEnd)}`}
        description={
          props.status === 'sent'
            ? `Sent ${props.sentAt ? new Date(props.sentAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}${props.sentByName ? ` by ${props.sentByName}` : ''}. Sent reports are locked.`
            : `${longDate(props.periodStart)} to ${longDate(props.periodEnd)}. Check it over, untick anything the client should not see, then send.`
        }
        actions={
          <>
            {props.pdfUrl ? <a href={props.pdfUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">Download PDF</a> : null}
            {props.xlsxUrl ? <a href={props.xlsxUrl} className="btn btn-text btn-sm">Timesheet</a> : null}
            {!readOnly ? (
              <>
                <button type="button" disabled={pending} onClick={rebuild} className="btn btn-text btn-sm" title="Pull the latest tasks, meetings and time, and redraft the summary">Rebuild</button>
                <a href="#send" className="btn btn-ghost btn-sm">Send to client</a>
              </>
            ) : null}
          </>
        }
      />

      {props.narrativeError ? (
        <div className="rounded-card border border-[var(--amber)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[var(--amber-strong)]">
          <strong>The summary was not written.</strong> Everything else in the report is there. Write the summary below, or click Rebuild to try again. ({props.narrativeError})
        </div>
      ) : null}
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      {flash ? <p className="text-sm text-[var(--green-strong)]">{flash}</p> : null}

      {s ? (
        <div className="os-card overflow-hidden p-0">
          <div className="stats-bar border-b-0!">
            <div className="stat-item">
              <div className="stat-label">Hours this period</div>
              <div className="stat-value">{hrs(s.hours.used_in_period)}</div>
              <div className="stat-sub">{singleMonth?.included != null ? `${hrs(singleMonth.used)} of ${hrs(singleMonth.included)} this billing month` : `${timeLog.length} entries`}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Hours to date</div>
              <div className="stat-value">{hrs(s.all_time?.hours ?? null)}</div>
              <div className="stat-sub">{s.all_time?.first_entry ? `since ${longDate(s.all_time.first_entry)}` : 'Rebuild to add'}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Tasks completed</div>
              <div className="stat-value">{tasksDone}</div>
              <div className="stat-sub">{s.in_progress.filter((t) => visible(t.key)).length} in progress</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Meetings and contact</div>
              <div className="stat-value">{contactCount}</div>
              <div className="stat-sub">{s.meetings.filter((m) => visible(m.key)).length} meetings, {touch.filter((t) => visible(t.key)).length} calls and emails</div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="os-card self-start overflow-hidden p-0 xl:sticky xl:top-4">
          {props.pdfUrl ? (
            <iframe key={props.updatedAt} src={`${props.pdfUrl}#view=FitH`} title="Report PDF" className="block h-[78vh] min-h-[560px] w-full bg-[var(--surface-2)]" />
          ) : (
            <p className="p-6 text-sm text-[var(--text-3)]">The PDF is not ready. Click Rebuild to make it.</p>
          )}
        </div>

        <div className="space-y-4">
          <RailCard id="send" title={readOnly ? 'Sent to' : 'Send to client'} aside={readOnly ? undefined : 'PDF and timesheet attached'}>
            <div className="flex flex-wrap gap-1.5">
              {recipients.map((r) => (
                <span key={r} className="inline-flex items-center gap-1.5 rounded-chip bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--text)]">
                  {r}
                  {!readOnly ? <button type="button" aria-label={`Remove ${r}`} onClick={() => saveRecipients(recipients.filter((x) => x !== r))} className="text-[var(--text-3)] hover:text-[var(--red-strong)]">✕</button> : null}
                </span>
              ))}
              {recipients.length === 0 ? <span className="text-xs text-[var(--text-3)]">Nobody yet. Add the client below.</span> : null}
            </div>
            {!readOnly && props.suggested.some((sg) => !recipients.includes(sg.email.toLowerCase())) ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {props.suggested.filter((sg) => !recipients.includes(sg.email.toLowerCase())).map((sg) => (
                  <button key={sg.email} type="button" onClick={() => addRecipient(sg.email)} className="rounded-chip border border-dashed border-[var(--border-light)] px-2.5 py-1 text-xs text-[var(--text-2)] hover:border-[var(--accent)] hover:text-[var(--accent-strong)]">
                    + {sg.name}
                  </button>
                ))}
              </div>
            ) : null}
            {!readOnly ? (
              <>
                <div className="mt-3 flex gap-2">
                  <input className="os-input w-full text-sm" type="email" placeholder="name@client.com" value={recipientInput} onChange={(e) => setRecipientInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRecipient(recipientInput) } }} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => addRecipient(recipientInput)}>Add</button>
                </div>
                <button type="button" disabled={pending || recipients.length === 0} onClick={send} className="btn btn-primary mt-3 w-full">
                  {recipients.length ? `Send to ${recipients.length === 1 ? recipients[0] : `${recipients.length} people`}` : 'Add someone to send to'}
                </button>
              </>
            ) : null}
          </RailCard>

          <RailCard title="Summary" aside={readOnly ? undefined : 'Drafted for you, edit freely'}>
            <label className="field-label" htmlFor="rep-exec">Headline</label>
            <textarea id="rep-exec" className={`${textarea} min-h-[8rem]`} value={exec} onChange={(e) => setExec(e.target.value)} readOnly={readOnly} />
            <label className="field-label mt-3 block" htmlFor="rep-outlook">Looking ahead</label>
            <textarea id="rep-outlook" className={`${textarea} min-h-[5rem]`} value={outlook} onChange={(e) => setOutlook(e.target.value)} readOnly={readOnly} />
            <label className="field-label mt-3 block" htmlFor="rep-hours">Note on hours (optional)</label>
            <textarea id="rep-hours" className={`${textarea} min-h-[3rem]`} value={hoursNote} onChange={(e) => setHoursNote(e.target.value)} readOnly={readOnly} />
            {s?.risks.length ? (
              <>
                <label className="field-label mt-3 block" htmlFor="rep-risks">Note on risks (optional)</label>
                <textarea id="rep-risks" className={`${textarea} min-h-[3rem]`} value={risks} onChange={(e) => setRisks(e.target.value)} readOnly={readOnly} />
              </>
            ) : null}
            {!readOnly ? (
              <button type="button" disabled={pending || !proseDirty} onClick={saveProse} className="btn btn-ghost btn-sm mt-3">
                {proseDirty ? 'Save and update PDF' : 'Saved'}
              </button>
            ) : null}
          </RailCard>

          {s ? (
            <RailCard title="What's in the report" aside={totalItems ? `${shownItems} of ${totalItems} shown` : undefined}>
              {groups.length === 0 ? (
                <p className="text-sm text-[var(--text-3)]">No tasks, meetings, calls or emails in this period. The time log still goes in.</p>
              ) : (
                <div className="space-y-3">
                  {groups.map((g) => (
                    <div key={g.head}>
                      <p className="mb-1 text-xs font-semibold text-[var(--text-2)]">{g.head}</p>
                      <ul className="space-y-0.5">
                        {g.items.map((it) => {
                          const on = visible(it.key)
                          return (
                            <li key={it.key || it.text}>
                              <label className={`flex cursor-pointer items-start gap-2 rounded-control px-1.5 py-1 text-sm hover:bg-[var(--surface-2)] ${on ? 'text-[var(--text)]' : 'text-[var(--text-3)] line-through'}`}>
                                <input type="checkbox" className="mt-[3px] accent-[var(--accent)]" checked={on} disabled={readOnly || pending || !it.key} onChange={() => toggle(it.key)} />
                                <span className="min-w-0 flex-1">{it.text}</span>
                                <span className="shrink-0 text-xs text-[var(--text-3)] no-underline">{it.meta}</span>
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-3 text-xs text-[var(--text-3)]">Untick anything the client should not see. Every hour logged always goes in, so the totals add up.</p>
            </RailCard>
          ) : null}

          {s && !readOnly && unworded.length ? (
            <RailCard title="Time wording" aside={`${unworded.length} of ${timeLog.length} entries`}>
              <p className="text-sm text-[var(--text-2)]">
                These entries have no client wording yet, so the report shows them as delivery work. Your own notes are shown in grey and never go out unless you use them.
              </p>
              {unworded.some((t) => props.timeNotes[t.key]) ? (
                <button type="button" disabled={pending} onClick={() => run(() => copyNotesToWordingAction(props.reportId), 'Notes used as wording')} className="btn btn-ghost btn-sm mt-3">
                  Use my notes for all
                </button>
              ) : null}
              <ul className="mt-3 space-y-3">
                {unworded.map((t) => (
                  <li key={t.key} className="border-t border-[var(--border)] pt-3">
                    <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--text-3)]">
                      <span>{day(t.date)}{t.project ? ` · ${t.project}` : ''}</span>
                      <span className="tabular-nums">{hrs(t.hours)}</span>
                    </div>
                    {props.timeNotes[t.key] ? <p className="mt-1 text-xs italic text-[var(--text-3)]">Your note: {props.timeNotes[t.key]}</p> : null}
                    <div className="mt-1.5 flex gap-2">
                      <input
                        className="os-input w-full text-sm"
                        placeholder="What the client should read"
                        value={wording[t.key] ?? ''}
                        onChange={(e) => setWording({ ...wording, [t.key]: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveWording(t.key) } }}
                      />
                      <button type="button" className="btn btn-ghost btn-sm" disabled={pending || !(wording[t.key] ?? '').trim()} onClick={() => saveWording(t.key)}>Save</button>
                    </div>
                  </li>
                ))}
              </ul>
            </RailCard>
          ) : null}
        </div>
      </div>
    </div>
  )
}
