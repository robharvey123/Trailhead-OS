import type { ReactNode } from 'react'

export type SettingsTone = 'green' | 'amber' | 'red' | 'grey'

/** A small state pill for a card header: Connected, Sandbox, Not set up. */
export function SettingsPill({ tone, children }: { tone: SettingsTone; children: ReactNode }) {
  return <span className={`status-badge no-dot status-${tone} shrink-0`}>{children}</span>
}

/**
 * One block of settings. A title, one line on what it controls, an optional
 * state pill, then the fields. Forms inside put their own footer at the foot
 * of the card (see SettingsForm).
 */
export default function SettingsCard({
  id,
  title,
  description,
  status,
  actions,
  children,
  flush = false,
}: {
  id?: string
  title: ReactNode
  description?: ReactNode
  status?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  /** Drop the body padding, for tables and lists that run edge to edge. */
  flush?: boolean
}) {
  return (
    <section id={id} className="os-card scroll-mt-6 overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
            {status}
          </div>
          {description ? <p className="mt-1 max-w-2xl text-sm text-[color:var(--text-2)]">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children ? <div className={flush ? 'mt-4' : 'px-5 pb-5 pt-4 sm:px-6'}>{children}</div> : <div className="pb-5" />}
    </section>
  )
}

/** A labelled field. Put the input inside. */
export function Field({
  label,
  hint,
  children,
  wide = false,
}: {
  label: ReactNode
  hint?: ReactNode
  children: ReactNode
  /** Span both columns of a two-column field grid. */
  wide?: boolean
}) {
  return (
    <label className={`block text-sm ${wide ? 'md:col-span-2' : ''}`}>
      <span className="field-label block">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint ? <span className="mt-1.5 block text-xs text-[color:var(--text-3)]">{hint}</span> : null}
    </label>
  )
}

/** A read-only value laid out like a field. */
export function ReadOnlyField({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="text-sm">
      <p className="field-label">{label}</p>
      <p className="mt-1.5 text-[color:var(--text)]">{value}</p>
      {hint ? <p className="mt-1 text-xs text-[color:var(--text-3)]">{hint}</p> : null}
    </div>
  )
}

/** A row inside a card: label and help on the left, a control on the right. */
export function SettingsRow({
  title,
  description,
  control,
}: {
  title: ReactNode
  description?: ReactNode
  control: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border)] py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[color:var(--text)]">{title}</p>
        {description ? <p className="mt-0.5 max-w-xl text-xs text-[color:var(--text-3)]">{description}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{control}</div>
    </div>
  )
}
