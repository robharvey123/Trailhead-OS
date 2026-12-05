'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { savedHref, type SavedReport } from '@/lib/books/reports/saved'
import { SCHEDULES, SCHEDULE_LABELS, WEEKDAYS, describeSchedule, type Schedule } from '@/lib/books/reports/schedule'

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; id?: string }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as { error?: string; id?: string }
  return { ok: res.ok, error: data.error, id: data.id }
}

/** Saves the report on screen, or updates the saved report it was opened from. */
export function SaveReportButton({
  reportKey,
  params,
  saved,
  defaultName,
}: {
  reportKey: string
  params: Record<string, string>
  saved: Pick<SavedReport, 'id' | 'name' | 'pinned'> | null
  defaultName: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(saved?.name ?? defaultName)
  const [pinned, setPinned] = useState(saved?.pinned ?? false)
  const [rolling, setRolling] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const payload = () => ({ ...params, ...(rolling ? { rolling: '1' } : {}) })

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        {saved ? 'Saved report' : 'Save report'}
      </button>
    )
  }
  return (
    <form
      className="os-card flex w-full flex-wrap items-end gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        const r = await send('/api/books/saved-reports', 'POST', { name, report_key: reportKey, params: payload(), pinned })
        setBusy(false)
        if (!r.ok || !r.id) return setError(r.error ?? 'Could not save')
        router.push(savedHref({ id: r.id, reportKey: reportKey as SavedReport['reportKey'], params: payload() }))
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Name</span>
        <input className="os-input w-72" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={rolling} onChange={(e) => setRolling(e.target.checked)} />
        Always the current period
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        Pin to Books overview
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {saved ? 'Save as new' : 'Save'}
      </button>
      {saved ? (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            const r = await send(`/api/books/saved-reports/${saved.id}`, 'PATCH', { name, params: payload(), pinned })
            setBusy(false)
            if (!r.ok) return setError(r.error ?? 'Could not update')
            setDone('Updated')
            router.refresh()
          }}
        >
          Update “{saved.name}”
        </button>
      ) : null}
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Close
      </button>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
      {done ? <p className="w-full text-sm text-[color:var(--text-2)]">{done}</p> : null}
    </form>
  )
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const day = (d: string) => dateFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`))

/** Email schedule for one saved report. */
function ScheduleEditor({ report, defaultRecipient, onDone }: { report: SavedReport; defaultRecipient: string; onDone: () => void }) {
  const router = useRouter()
  const [schedule, setSchedule] = useState<Schedule>(report.schedule === 'none' ? 'monthly' : report.schedule)
  const [scheduleDay, setScheduleDay] = useState(report.scheduleDay)
  const [recipients, setRecipients] = useState(report.recipients.length > 0 ? report.recipients.join(', ') : defaultRecipient)
  const [pdf, setPdf] = useState(report.formats.includes('pdf'))
  const [xlsx, setXlsx] = useState(report.formats.includes('xlsx'))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const formats = [...(pdf ? ['pdf'] : []), ...(xlsx ? ['xlsx'] : [])]

  const save = async (next: Schedule) => {
    setBusy(true)
    setMessage(null)
    const r = await send(`/api/books/saved-reports/${report.id}`, 'PATCH', { schedule: next, schedule_day: Math.min(scheduleDay, next === 'weekly' ? 7 : 28), recipients, formats })
    setBusy(false)
    if (!r.ok) return setMessage({ ok: false, text: r.error ?? 'Could not save' })
    router.refresh()
    onDone()
  }

  return (
    <div className="flex flex-wrap items-end gap-3 p-4">
      <label className="text-sm">
        <span className="field-label block">Email it</span>
        <select className="os-input" value={schedule} onChange={(e) => setSchedule(e.target.value as Schedule)}>
          {SCHEDULES.filter((x) => x !== 'none').map((x) => (
            <option key={x} value={x}>
              {SCHEDULE_LABELS[x]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">{schedule === 'weekly' ? 'On' : 'On day'}</span>
        <select className="os-input" value={scheduleDay} onChange={(e) => setScheduleDay(Number(e.target.value))}>
          {schedule === 'weekly'
            ? WEEKDAYS.map((w, i) => (
                <option key={w} value={i + 1}>
                  {w}
                </option>
              ))
            : Array.from({ length: 28 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">To</span>
        <input className="os-input w-72" value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="name@example.com, another@example.com" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pdf} onChange={(e) => setPdf(e.target.checked)} />
        PDF
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={xlsx} onChange={(e) => setXlsx(e.target.checked)} />
        Excel
      </label>
      <button type="button" className="btn btn-primary" disabled={busy || formats.length === 0} onClick={() => save(schedule)}>
        Save schedule
      </button>
      {report.schedule !== 'none' ? (
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save('none')}>
          Stop emailing
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy || report.recipients.length === 0}
        title={report.recipients.length === 0 ? 'Save a schedule with recipients first' : undefined}
        onClick={async () => {
          setBusy(true)
          setMessage(null)
          const r = await send(`/api/books/saved-reports/${report.id}/send`, 'POST')
          setBusy(false)
          setMessage(r.ok ? { ok: true, text: `Sent to ${report.recipients.join(', ')}` } : { ok: false, text: r.error ?? 'Could not send' })
          if (r.ok) router.refresh()
        }}
      >
        Send now
      </button>
      <p className="w-full text-xs text-[color:var(--text-3)]">
        A report kept to the current period covers the last complete month or quarter, or the year to the day before it is sent.
      </p>
      {message ? <p className={`w-full text-sm ${message.ok ? 'text-[color:var(--text-2)]' : 'text-[var(--red-strong)]'}`}>{message.text}</p> : null}
    </div>
  )
}

/** The saved reports list, with pin, email schedule and delete. */
export function SavedReportsList({ reports, titles, defaultRecipient }: { reports: SavedReport[]; titles: Record<string, string>; defaultRecipient: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="os-card overflow-x-auto p-0">
      <table className="data-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Report</th>
            <th>Email</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {reports.map((r) => [
            <tr key={r.id}>
              <td>
                <Link href={savedHref(r)} className="font-medium hover:text-[color:var(--accent-strong)]">
                  {r.name}
                </Link>
                {r.pinned ? <span className="ml-2 text-xs text-[color:var(--text-3)]">Pinned</span> : null}
              </td>
              <td className="text-sm text-[color:var(--text-2)]">{titles[r.reportKey] ?? r.reportKey}</td>
              <td className="text-sm text-[color:var(--text-2)]">
                <p>{describeSchedule(r.schedule, r.scheduleDay)}</p>
                {r.schedule !== 'none' && r.nextSendOn ? <p className="text-xs text-[color:var(--text-3)]">Next {day(r.nextSendOn)}</p> : null}
                {r.lastSentAt ? <p className="text-xs text-[color:var(--text-3)]">Last sent {day(r.lastSentAt)}</p> : null}
                {r.lastError ? <p className="text-xs text-[var(--red-strong)]">{r.lastError}</p> : null}
              </td>
              <td className="whitespace-nowrap text-right">
                <button type="button" className="btn btn-ghost" onClick={() => setEditing(editing === r.id ? null : r.id)}>
                  Email
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy === r.id}
                  onClick={async () => {
                    setBusy(r.id)
                    const res = await send(`/api/books/saved-reports/${r.id}`, 'PATCH', { pinned: !r.pinned })
                    setBusy(null)
                    if (!res.ok) return setError(res.error ?? 'Could not change')
                    router.refresh()
                  }}
                >
                  {r.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy === r.id}
                  onClick={async () => {
                    setBusy(r.id)
                    const res = await send(`/api/books/saved-reports/${r.id}`, 'DELETE')
                    setBusy(null)
                    if (!res.ok) return setError(res.error ?? 'Could not delete')
                    router.refresh()
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>,
            editing === r.id ? (
              <tr key={`${r.id}-schedule`}>
                <td colSpan={4} className="p-0">
                  <ScheduleEditor report={r} defaultRecipient={defaultRecipient} onDone={() => setEditing(null)} />
                </td>
              </tr>
            ) : null,
          ])}
        </tbody>
      </table>
      {error ? <p className="p-4 text-sm text-[var(--red-strong)]">{error}</p> : null}
    </div>
  )
}
