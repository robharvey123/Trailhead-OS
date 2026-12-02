'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { AccessBanner, FieldInput } from '@/components/rfi/client/Fields'
import Uploader, { type UploadedFile } from '@/components/rfi/client/Uploader'
import { useSaveQueue } from '@/components/rfi/client/useSaveQueue'
import {
  PASSWORD_REJECTED_MESSAGE,
  computeProgress,
  looksLikePassword,
  stateSatisfiesRequired,
  valueHasContent,
  visibleKeys,
  type LogicAnswer,
} from '@/lib/rfi/logic'
import type { PublicRfi, PublicRfiItem } from '@/lib/rfi/public'
import type { RfiResponseState, RfiValue } from '@/lib/rfi/types'

/**
 * The client's side of an information request. One question set at a time,
 * big targets, plain English, autosave with an offline queue, and nothing a
 * small business owner on a van seat needs to think about.
 */

type Screen = { kind: 'welcome' } | { kind: 'section'; index: number } | { kind: 'review' } | { kind: 'thanks' }

interface ItemState {
  value: RfiValue
  state: RfiResponseState
  help_note: string | null
  files: UploadedFile[]
}

const NO_DONT_HAVE = new Set(['yesno', 'choice', 'multichoice', 'date'])

const BTN_PRIMARY =
  'min-h-14 rounded-xl bg-[#0F172A] px-6 text-[19px] font-semibold text-white hover:bg-[#1E293B] focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300 disabled:opacity-60'
const BTN_SECONDARY =
  'min-h-14 rounded-xl border-2 border-slate-300 bg-white px-6 text-[19px] font-semibold text-slate-900 hover:border-slate-400 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300'
const CHIP =
  'min-h-12 rounded-full border-2 px-4 text-[16px] font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300'

function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`
}

function formatDue(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

function HelpBar({ rfi }: { rfi: PublicRfi }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-sky-50 p-3 text-[16px]">
      <span className="font-medium text-slate-800">Need a hand?</span>
      <a href={telHref(rfi.from.phone)} className="inline-flex min-h-12 items-center rounded-full bg-sky-700 px-4 font-semibold text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300">
        Call {rfi.from.first_name} on {rfi.from.phone}
      </a>
      <a href={`mailto:${rfi.from.email}`} className="inline-flex min-h-12 items-center rounded-full border-2 border-sky-700 px-4 font-semibold text-sky-800 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300">
        Email
      </a>
    </div>
  )
}

export default function RfiClient({ token, initial, preview = false }: { token: string; initial: PublicRfi; preview?: boolean }) {
  const rfi = initial
  const [items, setItems] = useState<Record<string, ItemState>>(() =>
    Object.fromEntries(initial.items.map((i) => [i.id, { value: i.value, state: i.state, help_note: i.help_note, files: i.files }]))
  )
  const [screen, setScreen] = useState<Screen>({ kind: 'welcome' })
  const [inactive, setInactive] = useState(false)
  const [rejected, setRejected] = useState<Record<string, string>>({})
  const [helpOpen, setHelpOpen] = useState<Record<string, boolean>>({})
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [submitted, setSubmitted] = useState(initial.status === 'submitted')
  const [submitting, setSubmitting] = useState(false)
  const [confirmMissing, setConfirmMissing] = useState<null | Array<{ key: string; label: string }>>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)

  const announce = useCallback((message: string) => {
    setAnnouncement('')
    setTimeout(() => setAnnouncement(message), 30)
  }, [])

  const queue = useSaveQueue({
    token: preview ? 'preview' : token,
    onInactive: () => setInactive(true),
    onSaved: (itemId, state) => setItems((all) => (all[itemId] ? { ...all, [itemId]: { ...all[itemId], state } } : all)),
    onRejected: ({ item_id, message }) => {
      setRejected((r) => ({ ...r, [item_id]: message }))
      announce(message)
    },
  })

  // Preview as client: nothing leaves the browser.
  const enqueue: typeof queue.enqueue = preview ? () => {} : queue.enqueue
  const flushNow = queue.flushNow
  const status = preview ? 'idle' : queue.status
  const pendingValues = queue.pendingValues

  useEffect(() => {
    if (status === 'saved') announce('Saved')
    if (status === 'retrying') announce('Not saved yet, retrying')
  }, [status, announce])

  /* ---------- derived ---------- */
  const answers = useMemo(() => {
    const map = new Map<string, LogicAnswer>()
    for (const item of rfi.items) {
      const s = items[item.id]
      const hasFiles = (s?.files.length ?? 0) > 0
      map.set(item.key, { value: s?.value ?? null, state: hasFiles && s?.state === 'empty' ? 'answered' : (s?.state ?? 'empty') })
    }
    return map
  }, [items, rfi.items])

  const logicItems = useMemo(() => rfi.items.map((i) => ({ key: i.key, type: i.type, enabled: true, required: i.required, show_if: i.show_if })), [rfi.items])
  const visible = useMemo(() => visibleKeys(logicItems, answers), [logicItems, answers])
  const progress = useMemo(() => computeProgress(logicItems, answers), [logicItems, answers])

  const sections = useMemo(
    () =>
      rfi.sections
        .map((s) => ({ ...s, items: rfi.items.filter((i) => i.section_key === s.key && visible.has(i.key)) }))
        .filter((s) => s.items.length > 0),
    [rfi.sections, rfi.items, visible]
  )

  const sectionDone = (s: (typeof sections)[number]) => s.items.every((i) => (answers.get(i.key)?.state ?? 'empty') !== 'empty')

  useEffect(() => {
    headingRef.current?.focus()
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' })
  }, [screen])

  /* ---------- changes ---------- */
  function setItem(item: PublicRfiItem, patch: Partial<ItemState>) {
    setItems((all) => ({ ...all, [item.id]: { ...all[item.id], ...patch } }))
  }

  function onValue(item: PublicRfiItem, value: RfiValue, commit: boolean) {
    if (item.type === 'access' && looksLikePassword(value)) {
      setRejected((r) => ({ ...r, [item.id]: PASSWORD_REJECTED_MESSAGE }))
      setItem(item, { value })
      return
    }
    setRejected((r) => {
      if (!r[item.id]) return r
      const next = { ...r }
      delete next[item.id]
      return next
    })
    const current = items[item.id]
    const files = current?.files.length ?? 0
    const state: RfiResponseState = valueHasContent(item.type, value, files) ? 'answered' : 'empty'
    setItem(item, { value, state })
    enqueue({ item_id: item.id, state, value, help_note: null }, commit ? 0 : 1000)
  }

  function setFlag(item: PublicRfiItem, flag: 'skipped' | 'dont_have' | 'need_help', helpNote: string | null = null) {
    const current = items[item.id]
    const toggledOff = current?.state === flag
    const fallback: RfiResponseState = valueHasContent(item.type, current?.value ?? null, current?.files.length ?? 0) ? 'answered' : 'empty'
    const state = toggledOff ? fallback : flag
    setItem(item, { state, help_note: state === 'need_help' ? helpNote : null })
    if (flag === 'need_help') setHelpOpen((h) => ({ ...h, [item.id]: !toggledOff }))
    enqueue({ item_id: item.id, state, value: current?.value ?? null, help_note: state === 'need_help' ? helpNote : null })
    announce(
      toggledOff
        ? 'Cleared'
        : flag === 'skipped'
          ? 'Skipped for now'
          : flag === 'dont_have'
            ? "Marked as don't have"
            : 'Marked as needing help'
    )
  }

  function go(next: Screen) {
    void flushNow()
    setDrawerOpen(false)
    setScreen(next)
  }

  async function doSubmit(confirm: boolean) {
    setSubmitError(null)
    setSubmitting(true)
    if (preview) {
      setSubmitting(false)
      setConfirmMissing(null)
      setSubmitted(true)
      go({ kind: 'thanks' })
      return
    }
    try {
      await flushNow()
      const res = await fetch(`/api/rfi-link/${token}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_missing: confirm }),
      })
      if (res.status === 410) {
        setInactive(true)
        return
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string; missing?: Array<{ key: string; label: string }> }
      if (res.status === 409) {
        setConfirmMissing(body.missing ?? [])
        return
      }
      if (!res.ok) {
        setSubmitError(body.error ?? 'That did not send. Please try again.')
        return
      }
      setConfirmMissing(null)
      setSubmitted(true)
      go({ kind: 'thanks' })
    } catch {
      setSubmitError('That did not send. Check your signal and try again. Your answers are saved.')
    } finally {
      setSubmitting(false)
    }
  }

  /* ---------- inactive ---------- */
  if (inactive) {
    const unsaved = Object.values(pendingValues())
      .map((p) => {
        const item = rfi.items.find((i) => i.id === p.item_id)
        if (!item) return null
        const v = p.value
        const text = typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v)
        return text ? `${item.label}: ${text}` : null
      })
      .filter(Boolean)
      .join('\n\n')
    return (
      <Shell rfi={rfi} preview={preview}>
        <h1 ref={headingRef} tabIndex={-1} className="text-[26px] font-bold text-slate-900 focus:outline-none">
          This link is no longer active
        </h1>
        <p className="mt-3 text-[18px] text-slate-700">
          Please contact {rfi.from.first_name} on <a className="font-semibold text-sky-800 underline" href={telHref(rfi.from.phone)}>{rfi.from.phone}</a> or{' '}
          <a className="font-semibold text-sky-800 underline" href={`mailto:${rfi.from.email}`}>{rfi.from.email}</a>.
        </p>
        {unsaved ? (
          <div className="mt-6">
            <p className="text-[18px] font-semibold text-slate-900">Your last changes did not save. Copy them so nothing is lost:</p>
            <textarea readOnly className="mt-2 block min-h-40 w-full rounded-xl border-2 border-slate-300 p-3 text-[16px]" value={unsaved} />
            <button type="button" className={`${BTN_SECONDARY} mt-3`} onClick={() => void navigator.clipboard?.writeText(unsaved)}>
              Copy my text
            </button>
          </div>
        ) : null}
      </Shell>
    )
  }

  const totalQuestions = progress.visible
  const doneQuestions = rfi.items.filter((i) => visible.has(i.key) && (answers.get(i.key)?.state ?? 'empty') !== 'empty').length

  /* ---------- render ---------- */
  return (
    <Shell rfi={rfi} preview={preview} status={status} onMenu={screen.kind === 'section' ? () => setDrawerOpen((o) => !o) : undefined} menuOpen={drawerOpen}>
      <p aria-live="polite" role="status" className="sr-only">
        {announcement}
      </p>

      {drawerOpen && screen.kind === 'section' ? (
        <nav aria-label="Sections" className="mb-6 rounded-2xl border-2 border-slate-200 bg-white p-2">
          <ul>
            {sections.map((s, i) => (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => go({ kind: 'section', index: i })}
                  aria-current={screen.index === i ? 'step' : undefined}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[18px] ${screen.index === i ? 'bg-sky-50 font-semibold' : ''}`}
                >
                  <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[14px] font-bold ${sectionDone(s) ? 'bg-emerald-600 text-white' : 'border-2 border-slate-300 text-slate-500'}`}>
                    {sectionDone(s) ? '✓' : i + 1}
                  </span>
                  <span className="flex-1">{s.title}</span>
                  <span className="sr-only">{sectionDone(s) ? 'done' : 'not finished'}</span>
                </button>
              </li>
            ))}
            <li>
              <button type="button" onClick={() => go({ kind: 'review' })} className="flex min-h-12 w-full items-center rounded-xl px-3 text-left text-[18px] font-semibold text-sky-800">
                Check and send
              </button>
            </li>
          </ul>
        </nav>
      ) : null}

      {screen.kind === 'welcome' ? (
        <section>
          <h1 ref={headingRef} tabIndex={-1} className="text-[28px] font-bold leading-tight text-slate-900 focus:outline-none">
            A few quick questions so we can build your website.
          </h1>
          {rfi.intro_message ? <p className="mt-4 whitespace-pre-line text-[18px] text-slate-700">{rfi.intro_message}</p> : null}
          <ul className="mt-5 space-y-2 text-[18px] text-slate-800">
            <li>About 15 minutes. You can stop and come back to this link at any time.</li>
            <li>Everything saves as you go.</li>
            <li>Not sure about something? Skip it, or press &quot;I need help&quot;.</li>
            {rfi.due_date ? <li className="font-semibold">It would help to have this by {formatDue(rfi.due_date)}.</li> : null}
          </ul>
          {submitted ? (
            <p className="mt-5 rounded-xl bg-emerald-50 p-4 text-[18px] text-emerald-900">
              You have already sent this. You can still add or change anything and it will reach {rfi.from.first_name}.
            </p>
          ) : null}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button type="button" className={BTN_PRIMARY} onClick={() => go({ kind: 'section', index: 0 })} disabled={sections.length === 0}>
              {rfi.returning ? 'Continue where you left off' : 'Start'}
            </button>
            {rfi.returning ? (
              <button type="button" className={BTN_SECONDARY} onClick={() => go({ kind: 'review' })}>
                See what is left
              </button>
            ) : null}
          </div>
          {rfi.returning ? (
            <p className="mt-4 text-[17px] text-slate-600">
              {doneQuestions} of {totalQuestions} questions done so far.
            </p>
          ) : null}
        </section>
      ) : null}

      {screen.kind === 'section' && sections[screen.index] ? (
        <section>
          <p className="text-[16px] font-semibold text-slate-600">
            Section {screen.index + 1} of {sections.length}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Your progress" aria-valuemin={0} aria-valuemax={sections.length} aria-valuenow={screen.index + 1}>
            <div className="h-full bg-sky-600 transition-[width] motion-reduce:transition-none" style={{ width: `${((screen.index + 1) / sections.length) * 100}%` }} />
          </div>
          <h1 ref={headingRef} tabIndex={-1} className="mt-4 text-[26px] font-bold text-slate-900 focus:outline-none">
            {sections[screen.index].title}
          </h1>

          <div className="mt-6 space-y-8">
            {sections[screen.index].items.map((item) => (
              <Question
                key={item.id}
                item={item}
                state={items[item.id]}
                token={token}
                fromFirst={rfi.from.first_name}
                preview={preview}
                rejected={rejected[item.id] ?? null}
                helpOpen={Boolean(helpOpen[item.id])}
                onValue={(v, c) => onValue(item, v, c)}
                onFlag={(f) => setFlag(item, f, items[item.id]?.help_note ?? null)}
                onHelpNote={(note, commit) => {
                  setItem(item, { help_note: note, state: 'need_help' })
                  enqueue({ item_id: item.id, state: 'need_help', value: items[item.id]?.value ?? null, help_note: note }, commit ? 0 : 1000)
                }}
                onFiles={(files) => {
                  const state: RfiResponseState = files.length > 0 ? 'answered' : 'empty'
                  setItem(item, { files, state })
                }}
                onInactive={() => setInactive(true)}
                announce={announce}
              />
            ))}
          </div>

          <div className="mt-10 grid grid-cols-2 gap-3">
            <button type="button" className={BTN_SECONDARY} onClick={() => go(screen.index === 0 ? { kind: 'welcome' } : { kind: 'section', index: screen.index - 1 })}>
              Back
            </button>
            <button
              type="button"
              className={BTN_PRIMARY}
              onClick={() => go(screen.index + 1 < sections.length ? { kind: 'section', index: screen.index + 1 } : { kind: 'review' })}
            >
              Next
            </button>
          </div>
        </section>
      ) : null}

      {screen.kind === 'review' ? (
        <section>
          <h1 ref={headingRef} tabIndex={-1} className="text-[26px] font-bold text-slate-900 focus:outline-none">
            Check and send
          </h1>
          <p className="mt-2 text-[18px] text-slate-700">
            {doneQuestions} of {totalQuestions} questions done. {progress.requiredDone} of {progress.requiredVisible} must-haves done.
          </p>
          <ul className="mt-5 space-y-2">
            {sections.map((s, i) => {
              const done = s.items.filter((it) => (answers.get(it.key)?.state ?? 'empty') !== 'empty').length
              return (
                <li key={s.key}>
                  <button type="button" onClick={() => go({ kind: 'section', index: i })} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border-2 border-slate-200 bg-white px-4 text-left text-[18px]">
                    <span className="font-medium text-slate-900">{s.title}</span>
                    <span className={`text-[16px] ${done === s.items.length ? 'font-semibold text-emerald-700' : 'text-slate-600'}`}>
                      {done} of {s.items.length}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>

          {progress.missingRequiredKeys.length > 0 ? (
            <div className="mt-6 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
              <h2 className="text-[20px] font-bold text-amber-950">Still needed</h2>
              <ul className="mt-2 space-y-1">
                {progress.missingRequiredKeys.map((key) => {
                  const item = rfi.items.find((i) => i.key === key)
                  const sectionIndex = sections.findIndex((s) => s.items.some((i) => i.key === key))
                  if (!item) return null
                  return (
                    <li key={key}>
                      <button type="button" onClick={() => go({ kind: 'section', index: Math.max(0, sectionIndex) })} className="min-h-12 text-left text-[18px] font-medium text-sky-900 underline underline-offset-4">
                        {item.label}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : (
            <p className="mt-6 rounded-xl bg-emerald-50 p-4 text-[18px] text-emerald-900">Everything we need is here. Thank you.</p>
          )}

          {confirmMissing ? (
            <div role="alertdialog" aria-labelledby="rfi-confirm-title" className="mt-6 rounded-2xl border-2 border-slate-300 bg-white p-4">
              <h2 id="rfi-confirm-title" className="text-[20px] font-bold text-slate-900">
                Some required items are still missing. Send anyway?
              </h2>
              <p className="mt-2 text-[17px] text-slate-700">You can add them later using this same link.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <button type="button" className={BTN_PRIMARY} disabled={submitting} onClick={() => void doSubmit(true)}>
                  Send anyway
                </button>
                <button type="button" className={BTN_SECONDARY} onClick={() => setConfirmMissing(null)}>
                  Not yet
                </button>
              </div>
            </div>
          ) : null}

          {submitError ? (
            <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-[18px] text-red-900">
              {submitError}
            </p>
          ) : null}

          {!confirmMissing ? (
            <button
              type="button"
              className={`${BTN_PRIMARY} mt-6 w-full`}
              disabled={submitting || (rfi.strict_required && progress.missingRequiredKeys.length > 0)}
              onClick={() => void doSubmit(false)}
            >
              {submitting ? 'Sending' : submitted ? 'Send my changes' : `Send to ${rfi.from.first_name}`}
            </button>
          ) : null}
          {rfi.strict_required && progress.missingRequiredKeys.length > 0 ? (
            <p className="mt-3 text-[17px] text-slate-700">Fill in the items above to send. Stuck? Call {rfi.from.first_name}.</p>
          ) : null}
        </section>
      ) : null}

      {screen.kind === 'thanks' ? (
        <section>
          <h1 ref={headingRef} tabIndex={-1} className="text-[28px] font-bold text-slate-900 focus:outline-none">
            Thanks, {rfi.from.first_name} has everything you&apos;ve sent.
          </h1>
          <div className="mt-4 space-y-3 text-[18px] text-slate-700">
            <p>What happens next: {rfi.from.first_name} will go through your answers and be in touch if anything needs a second look.</p>
            <p>This link keeps working. If you think of something else, or find more photos, come back and add them at any time.</p>
          </div>
          <button type="button" className={`${BTN_SECONDARY} mt-6`} onClick={() => go({ kind: 'review' })}>
            Add or change something
          </button>
        </section>
      ) : null}
    </Shell>
  )
}

function Shell({
  rfi,
  children,
  status,
  onMenu,
  menuOpen,
  preview,
}: {
  rfi: PublicRfi
  preview?: boolean
  children: React.ReactNode
  status?: string
  onMenu?: () => void
  menuOpen?: boolean
}) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[18px] leading-normal text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[720px] items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Image src="/logo-icon.svg" alt="Trailhead" width={32} height={32} className="h-8 w-8 shrink-0" priority />
            <p className="min-w-0 truncate text-[15px] text-slate-600">
              From <span className="font-semibold text-slate-900">{rfi.from.name}</span>, Trailhead Holdings
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <SaveIndicator status={status} />
            {onMenu ? (
              <button
                type="button"
                onClick={onMenu}
                aria-expanded={menuOpen}
                aria-label="All sections"
                className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-slate-300 bg-white focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300"
              >
                <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
      </header>
      {preview ? (
        <p role="status" className="bg-amber-100 px-4 py-2 text-center text-[16px] font-semibold text-amber-950">
          Preview as client. Nothing you type here is saved or sent.
        </p>
      ) : null}
      <main className="mx-auto max-w-[720px] px-4 pb-16 pt-6">
        {children}
        <div className="mt-10">
          <HelpBar rfi={rfi} />
        </div>
      </main>
    </div>
  )
}

function SaveIndicator({ status }: { status?: string }) {
  if (status === 'saving') return <span className="text-[15px] text-slate-600">Saving</span>
  if (status === 'saved')
    return (
      <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-emerald-700">
        <span aria-hidden="true">✓</span> Saved
      </span>
    )
  if (status === 'retrying') return <span className="text-[15px] font-semibold text-amber-800">Not saved yet, retrying</span>
  return null
}

function Question({
  item,
  state,
  token,
  fromFirst,
  preview,
  rejected,
  helpOpen,
  onValue,
  onFlag,
  onHelpNote,
  onFiles,
  onInactive,
  announce,
}: {
  item: PublicRfiItem
  state: ItemState | undefined
  token: string
  fromFirst: string
  preview: boolean
  rejected: string | null
  helpOpen: boolean
  onValue: (v: RfiValue, commit: boolean) => void
  onFlag: (f: 'skipped' | 'dont_have' | 'need_help') => void
  onHelpNote: (note: string, commit: boolean) => void
  onFiles: (files: UploadedFile[]) => void
  onInactive: () => void
  announce: (m: string) => void
}) {
  const labelId = `q-${item.id}`
  const helpId = `q-${item.id}-help`
  const current = state?.state ?? 'empty'
  const isFile = item.type === 'file' || item.type === 'files'
  const showDontHave = !NO_DONT_HAVE.has(item.type)
  const done = stateSatisfiesRequired(current)

  return (
    <fieldset className="rounded-2xl border-2 border-slate-200 bg-white p-4 sm:p-5" aria-describedby={item.help_text ? helpId : undefined}>
      <legend className="sr-only">{item.label}</legend>
      <div className="flex items-start justify-between gap-3">
        <h2 id={labelId} className="text-[20px] font-bold leading-snug text-slate-900">
          {item.label}
          {item.required ? <span className="ml-2 align-middle text-[14px] font-semibold text-slate-500">(needed)</span> : null}
        </h2>
        {done ? (
          <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[14px] font-semibold text-emerald-800">
            <span aria-hidden="true">✓</span> Done
          </span>
        ) : null}
      </div>
      {item.help_text ? (
        <p id={helpId} className="mt-1 text-[17px] text-slate-600">
          {item.help_text}
        </p>
      ) : null}
      {item.example_text ? <p className="mt-1 text-[16px] text-slate-500">For example: {item.example_text}</p> : null}
      {item.rework_note ? (
        <p className="mt-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-[17px] text-amber-950">
          <span className="font-semibold">A note from {fromFirst}:</span> {item.rework_note}
        </p>
      ) : null}

      <div className="mt-4">
        {item.type === 'access' ? <AccessBanner /> : null}
        {isFile ? (
          <Uploader
            token={token}
            itemId={item.id}
            single={item.type === 'file'}
            disabled={preview}
            files={state?.files ?? []}
            labelledBy={labelId}
            onFilesChange={onFiles}
            onInactive={onInactive}
            announce={announce}
          />
        ) : (
          <FieldInput type={item.type} options={item.options} value={state?.value ?? null} onChange={onValue} labelledBy={labelId} />
        )}
        {rejected ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-[17px] font-medium text-red-900">
            {rejected}
          </p>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={current === 'skipped'} onClick={() => onFlag('skipped')} className={`${CHIP} ${current === 'skipped' ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 text-slate-700'}`}>
          Skip for now
        </button>
        {showDontHave || isFile ? (
          <button type="button" aria-pressed={current === 'dont_have'} onClick={() => onFlag('dont_have')} className={`${CHIP} ${current === 'dont_have' ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 text-slate-700'}`}>
            I don&apos;t have this
          </button>
        ) : null}
        <button type="button" aria-pressed={current === 'need_help'} onClick={() => onFlag('need_help')} className={`${CHIP} ${current === 'need_help' ? 'border-amber-700 bg-amber-600 text-white' : 'border-amber-500 text-amber-900'}`}>
          I need help with this
        </button>
      </div>
      {current === 'need_help' || helpOpen ? (
        <div className="mt-3">
          <label htmlFor={`${labelId}-stuck`} className="mb-1 block text-[16px] font-semibold text-slate-700">
            What are you stuck on? (optional)
          </label>
          <textarea
            id={`${labelId}-stuck`}
            className="block min-h-24 w-full rounded-xl border-2 border-slate-300 p-3 text-[18px] focus:border-sky-600 focus:outline-none focus:ring-4 focus:ring-sky-200"
            value={state?.help_note ?? ''}
            onChange={(e) => onHelpNote(e.target.value, false)}
            onBlur={(e) => onHelpNote(e.target.value, true)}
          />
        </div>
      ) : null}
    </fieldset>
  )
}
