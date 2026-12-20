'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { initials } from '@/lib/crm/activity'

/**
 * Building blocks shared by the contact and account pages: the identity
 * header, the side-rail cards, fact rows, and the phone/foldable tab strip.
 * Below 900px of page width the rail collapses into tabs, so a phone shows one
 * thing at a time instead of a long stack of cards.
 */

export const RAIL_BREAK = '@min-[900px]'

export function Avatar({ name, square = false, size = 'lg' }: { name: string; square?: boolean; size?: 'lg' | 'sm' }) {
  const dim = size === 'lg' ? 'h-12 w-12 text-base sm:h-14 sm:w-14 sm:text-lg' : 'h-8 w-8 text-xs'
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center font-semibold ${dim} ${
        square ? 'rounded-[12px] bg-[var(--navy)] text-white' : 'rounded-full bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
      }`}
    >
      {initials(name)}
    </span>
  )
}

/** A small icon + text link under the name: email, phone, LinkedIn, website. */
export function FactChip({ href, icon, children, external = false, title }: { href?: string; icon: ReactNode; children: ReactNode; external?: boolean; title?: string }) {
  const cls =
    'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-chip border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs font-medium text-[color:var(--text-2)] no-underline transition hover:border-[var(--accent)] hover:text-[color:var(--accent-strong)]'
  const body = (
    <>
      <span className="shrink-0 text-[color:var(--text-3)]">{icon}</span>
      <span className="truncate">{children}</span>
    </>
  )
  if (!href) return <span className={cls} title={title}>{body}</span>
  return (
    <a href={href} className={cls} title={title} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
      {body}
    </a>
  )
}

export const Icons = {
  mail: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><rect x="3" y="5" width="14" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M3.5 6l6.5 5 6.5-5" fill="none" stroke="currentColor" strokeWidth="1.7" /></svg>
  ),
  phone: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M6.5 3.5l2 3-1.5 1.5a8 8 0 0 0 5 5l1.5-1.5 3 2-1 2.5c-6 .5-11.5-5-11-11z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
  ),
  web: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M3 10h14M10 3c2 2.2 2 11.8 0 14M10 3c-2 2.2-2 11.8 0 14" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
  ),
  linkedin: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M7 9v5M7 6.5v.01M10 14v-3a2 2 0 0 1 4 0v3M10 9v5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
  ),
  whatsapp: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M10 3a7 7 0 0 0-6 10.6L3 17l3.5-1A7 7 0 1 0 10 3z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M7.6 7.4l.9-.3.8 1.6-.6.6a4 4 0 0 0 2 2l.6-.6 1.6.8-.3.9c-2.6.4-5.4-2.4-5-5z" fill="currentColor" /></svg>
  ),
  pin: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M10 17s5-4.6 5-9a5 5 0 0 0-10 0c0 4.4 5 9 5 9z" fill="none" stroke="currentColor" strokeWidth="1.7" /><circle cx="10" cy="8" r="1.8" fill="currentColor" /></svg>
  ),
  video: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><rect x="2.5" y="5.5" width="10.5" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M13 9l4.5-2.5v7L13 11" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
  ),
  task: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M6.5 10.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ),
  quote: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M5 2.5h7l3.5 3.5v11.5H5z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M8 10h5M8 13.5h5M8 6.5h2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
  ),
  edit: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M13.5 3.5l3 3L7 16H4v-3z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
  ),
  person: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><circle cx="10" cy="7" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M3.8 17c.8-3.2 3.3-5 6.2-5s5.4 1.8 6.2 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
  ),
  folder: (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.5l2 2H16a1.5 1.5 0 0 1 1.5 1.5v7.5A1.5 1.5 0 0 1 16 16.5H4A1.5 1.5 0 0 1 2.5 15z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
  ),
}

/**
 * Record header: identity on top, actions underneath, until the card is wide
 * enough (1100px) for the full button row to sit beside the name without
 * squeezing it. Between 700px and 1100px (an unfolded phone, a tablet) the
 * actions run as one wrapping row under the name.
 */
export const HEADER_ROW = 'flex flex-col gap-4 @min-[1100px]:flex-row @min-[1100px]:items-start @min-[1100px]:justify-between'
/** The name side of HEADER_ROW: never narrower than a readable name. */
export const HEADER_IDENTITY = 'flex min-w-0 items-start gap-3 sm:gap-4 @min-[1100px]:min-w-[16rem] @min-[1100px]:flex-1'

/**
 * Header action buttons: squared, compact, icon + label. On a phone they sit
 * in a four-up grid so every action is one tap away (icons drop on a folded
 * phone so the labels fit); from 700px they run in a wrapping row, under the
 * name until 1100px and beside it after.
 */
export const ACTION_ROW = 'grid grid-cols-4 gap-1.5 @min-[700px]:flex @min-[700px]:flex-wrap @min-[1100px]:justify-end'
export const ACTION_BTN = 'btn btn-sm min-w-0 px-1.5! @min-[700px]:px-2.5! [&>svg]:hidden @min-[480px]:[&>svg]:block'

/** Move to a rail panel on a phone, then focus the first field inside it. */
export function focusPanel(id: string) {
  window.setTimeout(() => {
    const el = document.getElementById(id)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')?.focus({ preventScroll: true })
  }, 60)
}

/** Rail card: small heading with an optional count and action, then content. */
export function RailCard({
  title,
  count,
  action,
  children,
  className = '',
}: {
  title: string
  count?: number
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`os-card min-w-0 ${className}`}>
      <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <h2 className="text-sm font-semibold text-[color:var(--text)]">
          {title}
          {count ? <span className="ml-1.5 font-medium text-[color:var(--text-3)]">{count}</span> : null}
        </h2>
        {action}
      </header>
      <div className="px-4 pb-4 pt-3 sm:px-5">{children}</div>
    </section>
  )
}

export function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-[var(--border)] py-2 text-sm first:border-t-0 first:pt-0">
      <span className="shrink-0 text-[color:var(--text-3)]">{label}</span>
      <span className="min-w-0 text-right text-[color:var(--text)] [overflow-wrap:anywhere]">{children}</span>
    </div>
  )
}

/** Tiny sub-heading inside a rail card. */
export function RailLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-0.5 mt-3 flex items-center justify-between gap-2 first:mt-0">
      <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[color:var(--text-3)]">{children}</p>
      {action}
    </div>
  )
}

/** One compact linked row: title on the left, a status or amount on the right. */
export function RailRow({ href, title, sub, right }: { href?: string; title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-[color:var(--text)]">{title}</p>
        {sub ? <p className="truncate text-xs text-[color:var(--text-3)]">{sub}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </>
  )
  const cls = 'flex items-center gap-3 rounded-control px-2 py-2 -mx-2 no-underline transition hover:bg-[var(--surface)]'
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}

export type StatusTone = 'green' | 'red' | 'amber' | 'blue' | 'grey'

const TONE_CLASS: Record<StatusTone, string> = {
  green: 'text-[color:var(--green-strong)]',
  red: 'text-[color:var(--red-strong)]',
  amber: 'text-[color:var(--amber-strong)]',
  blue: 'text-[color:var(--accent-strong)]',
  grey: 'text-[color:var(--text-3)]',
}

/** Small coloured dot and label: a status that takes a fraction of a pill's room. */
export function StatusText({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={`inline-flex w-[4.75rem] shrink-0 items-center gap-1.5 text-[11px] font-semibold ${TONE_CLASS[tone]}`}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{children}</span>
    </span>
  )
}

/** One tight single-line row: title, a muted reference beside it, then amount and status. */
export function CompactRow({ href, title, sub, amount, status }: { href?: string; title: ReactNode; sub?: ReactNode; amount?: ReactNode; status?: ReactNode }) {
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate text-[13px] text-[color:var(--text)]">
        {title}
        {sub ? <span className="ml-1.5 text-xs text-[color:var(--text-3)]">{sub}</span> : null}
      </span>
      {amount != null ? <span className="shrink-0 text-[13px] font-medium tabular-nums text-[color:var(--text)]">{amount}</span> : null}
      {status}
    </>
  )
  const cls = '-mx-2 flex items-center gap-2.5 rounded-control px-2 py-1 no-underline transition hover:bg-[var(--surface)]'
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}

/**
 * A labelled rail section that shows the latest few rows and a Show all
 * toggle for the rest, so a long client history doesn't push everything else
 * off the screen.
 */
export function RailSection({ label, action, rows, limit = 3, allHref, allLabel }: {
  label: ReactNode
  action?: ReactNode
  rows: ReactNode[]
  limit?: number
  /** Optional page with the full list, linked once the section is expanded. */
  allHref?: string
  allLabel?: string
}) {
  const [open, setOpen] = useState(false)
  if (!rows.length) return null
  const hidden = rows.length - limit
  return (
    <>
      <RailLabel action={action}>{label}</RailLabel>
      <div>{open || hidden <= 0 ? rows : rows.slice(0, limit)}</div>
      {hidden > 0 ? (
        <div className="mt-0.5 flex items-center gap-3 text-xs">
          <button type="button" className="font-semibold text-[color:var(--accent-strong)]" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Show less' : `Show all ${rows.length}`}
          </button>
          {open && allHref ? (
            <Link href={allHref} className="text-[color:var(--text-3)] no-underline hover:text-[color:var(--accent-strong)]">
              {allLabel ?? 'Open list'}
            </Link>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

/** Notes box that saves when it loses focus. */
export function BackgroundNotes({ initial, onSave, placeholder }: { initial: string; onSave: (value: string) => Promise<void>; placeholder: string }) {
  const [value, setValue] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  return (
    <div>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={async () => {
          if (value === saved) return
          setState('saving')
          try {
            await onSave(value)
            setSaved(value)
            setState('saved')
          } catch {
            setState('error')
          }
        }}
        rows={value ? 5 : 2}
        placeholder={placeholder}
        className="os-textarea w-full resize-y px-3 py-2 text-sm"
      />
      <p className="mt-1 h-4 text-xs text-[color:var(--text-3)]" aria-live="polite">
        {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'error' ? <span className="text-[color:var(--red-strong)]">Could not save</span> : null}
      </p>
    </div>
  )
}

/** Phone and folded-foldable tab strip. Hidden once the rail fits beside the feed. */
export function MobileTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabbar px-1! overflow-x-auto rounded-card border border-[var(--border)] bg-[var(--bg)] @min-[900px]:hidden!" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? 'active' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count ? <span className="ml-1 text-[color:var(--text-3)]">{t.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** Panel visibility: shown when its tab is picked, always shown beside the feed on wide screens. */
export function panelClass(active: boolean) {
  return active ? 'min-w-0' : 'hidden min-w-0 @min-[900px]:block'
}

/** "⋯" overflow menu for secondary header actions. */
export function MoreMenu({ items, compact = false }: { items: Array<{ label: string; onClick?: () => void; href?: string; disabled?: boolean; title?: string } | null>; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const cls = 'block w-full rounded-control px-3 py-2 text-left text-sm text-[color:var(--text)] no-underline hover:bg-[var(--surface-2)] disabled:opacity-50 disabled:hover:bg-transparent'
  return (
    <div className={`relative ${compact ? 'min-w-0' : ''}`} ref={ref}>
      <button type="button" className={`btn btn-secondary ${compact ? 'btn-sm h-full w-full px-2!' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label="More actions" onClick={() => setOpen((v) => !v)}>
        ⋯
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-56 rounded-card border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-lg)]">
          {items.filter(Boolean).map((item) => {
            const it = item!
            return it.href ? (
              <Link key={it.label} role="menuitem" href={it.href} className={cls} onClick={() => setOpen(false)}>{it.label}</Link>
            ) : (
              <button key={it.label} type="button" role="menuitem" className={cls} disabled={it.disabled} title={it.title} onClick={() => { setOpen(false); it.onClick?.() }}>
                {it.label}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
