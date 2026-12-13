'use client'

import Link from 'next/link'
import { useMemo, useState, useSyncExternalStore, useTransition } from 'react'
import BookHeader from '@/components/booking/BookHeader'
import { bookAction, rescheduleAction } from '@/app/(book)/book/actions'
import type { BookingLocation, BookingQuestion } from '@/lib/booking/types'

export interface BookingTypeView {
  slug: string
  name: string
  description: string | null
  minutes: number
  location: BookingLocation
  locationLabel: string
  questions: BookingQuestion[]
  /** The brand's display name. */
  brand: string
}

const UK = 'Europe/London'
const ukTime = new Intl.DateTimeFormat('en-GB', { timeZone: UK, hour: '2-digit', minute: '2-digit' })
const ukWhen = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const dayTitle = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
const monthTitle = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const noop = () => () => {}
function browserZone(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return zone && zone !== UK ? zone : null
}

const keyDate = (key: string) => new Date(`${key}T12:00:00Z`)
const monthOf = (key: string) => key.slice(0, 7)

function shiftMonth(month: string, by: number): string {
  const d = new Date(`${month}-01T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + by)
  return d.toISOString().slice(0, 7)
}

/** The month's day keys laid out Monday first, with nulls for the blanks. */
function monthCells(month: string): (string | null)[] {
  const first = new Date(`${month}-01T12:00:00Z`)
  const lead = (first.getUTCDay() + 6) % 7
  const cells: (string | null)[] = Array(lead).fill(null)
  const d = new Date(first)
  while (d.toISOString().slice(0, 7) === month) {
    cells.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  while (cells.length % 7) cells.push(null)
  return cells
}

export default function BookingClient({
  slug,
  hostName,
  backHref,
  type,
  days,
  moving,
}: {
  slug: string
  hostName: string
  backHref: string | null
  type: BookingTypeView
  days: { date: string; slots: string[] }[]
  moving: { token: string; start: string } | null
}) {
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d.slots])), [days])
  const firstDay = days[0]?.date ?? null
  const lastDay = days[days.length - 1]?.date ?? null
  const [month, setMonth] = useState(firstDay ? monthOf(firstDay) : new Date().toISOString().slice(0, 7))
  const [date, setDate] = useState<string | null>(firstDay)
  const [slot, setSlot] = useState<string | null>(null)
  const [step, setStep] = useState<'pick' | 'form' | 'done'>('pick')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const [done, setDone] = useState<{ token: string | null; joinUrl: string | null } | null>(null)
  // The visitor's own time zone, read only in the browser (the server renders UK only).
  const localZone = useSyncExternalStore(noop, browserZone, () => null)
  const localTime = useMemo(
    () => (localZone ? new Intl.DateTimeFormat('en-GB', { timeZone: localZone, hour: '2-digit', minute: '2-digit' }) : null),
    [localZone]
  )

  const slots = date ? byDate.get(date) ?? [] : []
  const canPrev = firstDay ? month > monthOf(firstDay) : false
  const canNext = lastDay ? month < monthOf(lastDay) : false

  function pickSlot(s: string) {
    setSlot(s)
    setError(null)
    if (!moving) setStep('form')
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!slot) return
    const f = new FormData(e.currentTarget)
    const get = (k: string) => String(f.get(k) ?? '')
    setError(null)
    start(async () => {
      const res = await bookAction({
        slug,
        typeSlug: type.slug,
        start: slot,
        name: get('name'),
        email: get('email'),
        phone: get('phone'),
        company: get('company'),
        website: get('website'),
        answers: type.questions.map((q, i) => ({ label: q.label, answer: get(`q${i}`) })),
      })
      if (res.error) {
        setError(res.error)
        if (/just gone/.test(res.error)) setStep('pick')
        return
      }
      setDone({ token: res.token ?? null, joinUrl: res.joinUrl ?? null })
      setStep('done')
    })
  }

  function move() {
    if (!slot || !moving) return
    setError(null)
    start(async () => {
      const res = await rescheduleAction(moving.token, slot)
      if (res.error) {
        setError(res.error)
        return
      }
      setDone({ token: moving.token, joinUrl: null })
      setStep('done')
    })
  }

  const whenLabel = slot ? ukWhen.format(new Date(slot)) : null
  const endLabel = slot ? ukTime.format(new Date(new Date(slot).getTime() + type.minutes * 60_000)) : null

  return (
    <main className="mx-auto grid w-full max-w-[1000px] gap-6 px-4 py-8 sm:px-6 sm:py-14">
      <div className="os-card grid overflow-hidden md:grid-cols-[300px_minmax(0,1fr)]">
        {/* What is being booked */}
        <aside className="grid content-start gap-5 border-b border-[var(--border)] p-6 md:border-b-0 md:border-r">
          {backHref && step !== 'done' ? (
            <Link href={backHref} className="text-sm text-[var(--accent-strong)] no-underline hover:underline">← All calls</Link>
          ) : null}
          <BookHeader name={hostName} brand={type.brand} />
          <div className="grid gap-2">
            <h2 className="m-0 text-lg font-semibold text-[var(--text)]">{type.name}</h2>
            <dl className="m-0 grid gap-1.5 text-sm text-[var(--text-2)]">
              <div className="flex gap-2"><dt className="w-5 shrink-0" aria-label="Length">⏱</dt><dd className="m-0">{type.minutes} minutes</dd></div>
              <div className="flex gap-2"><dt className="w-5 shrink-0" aria-label="Where">⌖</dt><dd className="m-0">{type.locationLabel}</dd></div>
              {whenLabel ? (
                <div className="flex gap-2 font-medium text-[var(--text)]"><dt className="w-5 shrink-0" aria-label="When">◷</dt><dd className="m-0">{whenLabel} to {endLabel} UK time</dd></div>
              ) : null}
            </dl>
            {type.description ? <p className="m-0 whitespace-pre-line text-sm text-[var(--text-2)]">{type.description}</p> : null}
          </div>
          {moving ? (
            <p className="m-0 rounded-[10px] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">
              Moving your call from {ukWhen.format(new Date(moving.start))}. Pick a new time.
            </p>
          ) : null}
        </aside>

        <section className="min-w-0 p-6">
          {step === 'pick' ? (
            days.length === 0 ? (
              <p className="m-0 text-sm text-[var(--text-2)]">There are no free times in the next few weeks. Email to find another time.</p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_200px]">
                <div className="grid content-start gap-3">
                  <div className="flex items-center justify-between">
                    <h3 className="m-0 text-base font-semibold text-[var(--text)]">{monthTitle.format(new Date(`${month}-01T12:00:00Z`))}</h3>
                    <div className="flex gap-1">
                      <button type="button" className="btn btn-text" disabled={!canPrev} onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
                      <button type="button" className="btn btn-text" disabled={!canNext} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1 text-center">
                    {WEEK.map((w) => (
                      <span key={w} className="py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">{w}</span>
                    ))}
                    {monthCells(month).map((key, i) => {
                      if (!key) return <span key={`b${i}`} />
                      const open = byDate.has(key)
                      const selected = key === date
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={!open}
                          onClick={() => { setDate(key); setSlot(null) }}
                          aria-pressed={selected}
                          aria-label={dayTitle.format(keyDate(key))}
                          className={[
                            'mx-auto flex aspect-square w-full max-w-[46px] items-center justify-center rounded-full text-sm transition-colors',
                            selected
                              ? 'bg-[var(--blue)] font-semibold text-[var(--on-accent)]'
                              : open
                                ? 'bg-[var(--accent-dim)] font-semibold text-[var(--accent-strong)] hover:bg-[var(--blue)] hover:text-[var(--on-accent)]'
                                : 'cursor-default text-[var(--text-3)] opacity-60',
                          ].join(' ')}
                        >
                          {Number(key.slice(8))}
                        </button>
                      )
                    })}
                  </div>
                  <p className="m-0 text-xs text-[var(--text-3)]">
                    Times are UK time.{localZone ? ` Your time (${localZone.replace(/_/g, ' ')}) is shown under each one.` : ''}
                  </p>
                </div>

                <div className="grid content-start gap-2">
                  <h3 className="m-0 text-sm font-semibold text-[var(--text)]">{date ? dayTitle.format(keyDate(date)) : 'Pick a day'}</h3>
                  <div className="grid max-h-[420px] gap-2 overflow-y-auto pr-1">
                    {slots.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => pickSlot(s)}
                        className={[
                          'grid rounded-[10px] border px-3 py-2.5 text-center text-sm font-semibold transition-colors',
                          s === slot
                            ? 'border-[var(--blue)] bg-[var(--blue)] text-[var(--on-accent)]'
                            : 'border-[var(--border-light)] bg-white text-[var(--accent-strong)] hover:border-[var(--blue)]',
                        ].join(' ')}
                      >
                        {ukTime.format(new Date(s))}
                        {localTime ? <span className="text-[11px] font-normal opacity-80">{localTime.format(new Date(s))} yours</span> : null}
                      </button>
                    ))}
                  </div>
                  {moving ? (
                    <button type="button" className="btn btn-primary mt-2" disabled={!slot || pending} onClick={move}>
                      {pending ? 'Moving…' : slot ? `Move to ${ukTime.format(new Date(slot))}` : 'Pick a time'}
                    </button>
                  ) : null}
                  {error ? <p role="alert" className="m-0 text-sm text-[var(--red-strong)]">{error}</p> : null}
                </div>
              </div>
            )
          ) : null}

          {step === 'form' && slot ? (
            <form onSubmit={submit} className="grid max-w-[520px] gap-4">
              <button type="button" className="justify-self-start text-sm text-[var(--accent-strong)] hover:underline" onClick={() => setStep('pick')}>← Change time</button>
              <h3 className="m-0 text-base font-semibold text-[var(--text)]">Your details</h3>
              <label className="grid gap-1">
                <span className="os-label">Name</span>
                <input name="name" required maxLength={120} autoComplete="name" className="os-input" />
              </label>
              <label className="grid gap-1">
                <span className="os-label">Email</span>
                <input name="email" type="email" required maxLength={200} autoComplete="email" className="os-input" />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1">
                  <span className="os-label">Phone{type.location === 'phone' ? '' : ' (optional)'}</span>
                  <input name="phone" type="tel" required={type.location === 'phone'} maxLength={30} autoComplete="tel" className="os-input" />
                </label>
                <label className="grid gap-1">
                  <span className="os-label">Company (optional)</span>
                  <input name="company" maxLength={200} autoComplete="organization" className="os-input" />
                </label>
              </div>
              {type.questions.map((q, i) => (
                <label key={q.label} className="grid gap-1">
                  <span className="os-label">{q.label}{q.required ? '' : ' (optional)'}</span>
                  <textarea name={`q${i}`} required={q.required} rows={3} maxLength={2000} className="os-textarea" />
                </label>
              ))}
              {/* Honeypot: hidden from people, filled in by bots. */}
              <div aria-hidden className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
                <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
              </div>
              {error ? <p role="alert" className="m-0 text-sm text-[var(--red-strong)]">{error}</p> : null}
              <button type="submit" className="btn btn-primary justify-self-start" disabled={pending}>
                {pending ? 'Booking…' : 'Book the call'}
              </button>
              <p className="m-0 text-xs text-[var(--text-3)]">
                Your details go to {hostName} to arrange and follow up on this call, and nowhere else.
              </p>
            </form>
          ) : null}

          {step === 'done' && slot ? (
            <div className="grid max-w-[520px] gap-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--green-dim)] text-xl text-[var(--green-strong)]" aria-hidden>✓</div>
              <h3 className="m-0 font-[family-name:var(--serif)] text-2xl font-normal text-[var(--text)]">{moving ? 'Your call has moved' : 'You’re booked in'}</h3>
              <p className="m-0 text-sm text-[var(--text-2)]">
                {type.name}, {whenLabel} to {endLabel} UK time. {moving ? 'The new time is on its way by email.' : 'A confirmation with a calendar invite is on its way by email.'}
              </p>
              {done?.joinUrl ? (
                <p className="m-0 text-sm text-[var(--text-2)]">
                  Join here: <a href={done.joinUrl} className="break-all text-[var(--accent-strong)]">{done.joinUrl}</a>
                </p>
              ) : null}
              {done?.token ? (
                <Link href={`/book/manage/${done.token}`} className="btn btn-secondary justify-self-start no-underline">Reschedule or cancel</Link>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </main>
  )
}
