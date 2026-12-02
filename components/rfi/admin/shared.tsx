'use client'

import type { ReactNode } from 'react'
import { toast } from 'sonner'
import type { RfiLinkState, RfiRequestStatus } from '@/lib/rfi/types'
import { STATUS_LABEL } from '@/lib/rfi/types'

/** Small pieces shared by the RFI list, tracker, builder and record tabs. */

const STATUS_TONE: Record<RfiRequestStatus, string> = {
  draft: 'bg-[var(--surface-2,#f1f5f9)] text-[color:var(--text-2)]',
  sent: 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100',
  in_progress: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  submitted: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
  reviewed: 'bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100',
  closed: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-100',
}

export function RfiStatusPill({ status, archived }: { status: RfiRequestStatus; archived?: boolean }) {
  return (
    <span className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[status]}`}>
      {STATUS_LABEL[status]}
      {archived ? ', archived' : ''}
    </span>
  )
}

export const LINK_STATE_LABEL: Record<RfiLinkState, string> = {
  none: 'No link yet',
  active: 'Link active',
  expired: 'Link expired',
  revoked: 'Link revoked',
}

export function LinkStatePill({ state }: { state: RfiLinkState }) {
  const tone =
    state === 'active'
      ? 'text-emerald-700 dark:text-emerald-300'
      : state === 'none'
        ? 'text-[color:var(--text-3)]'
        : 'text-red-700 dark:text-red-300'
  return <span className={`text-xs font-medium ${tone}`}>{LINK_STATE_LABEL[state]}</span>
}

export function ProgressBar({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return (
    <div className="min-w-[120px]">
      <div className="flex justify-between text-xs text-[color:var(--text-2)]">
        <span>{label ?? `${done} of ${total} required`}</span>
        <span>{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function fmtDate(value: string | null | undefined): string {
  if (!value) return '-'
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '-'
  return new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export async function rfiFetch<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const res = await fetch(url, {
    ...rest,
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers ?? {}) } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(body.error || 'That did not work. Please try again.')
  return body
}

export function rfiAction<T = Record<string, unknown>>(id: string, action: string, extra: Record<string, unknown> = {}): Promise<T> {
  return rfiFetch<T>(`/api/rfi/${id}/actions`, { method: 'POST', json: { action, ...extra } })
}

/**
 * Builds the wa.me link on the server (making a live link if needed) and opens
 * WhatsApp with the message ready. The tab is opened before the request so
 * Safari does not treat it as a pop-up. Callers that await something else
 * first pass a tab they opened inside the click.
 */
export async function sendViaWhatsApp(id: string, preopened?: Window | null): Promise<{ url: string; whatsapp_url: string }> {
  const win = preopened === undefined ? window.open('', '_blank') : preopened
  try {
    const result = await rfiAction<{ url: string; whatsapp_url: string }>(id, 'send_whatsapp')
    if (win) {
      win.opener = null
      win.location.href = result.whatsapp_url
    } else {
      window.location.href = result.whatsapp_url
    }
    return result
  } catch (error) {
    win?.close()
    throw error
  }
}

export async function copyText(text: string, message = 'Copied'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(message)
    return true
  } catch {
    toast.error('Could not copy. Select the text and copy it by hand.')
    return false
  }
}

/** Labelled On/Off switch. The visible word matters: colour alone is not enough. */
export function OnOffSwitch({
  checked,
  onChange,
  label,
  disabled,
  size = 'md',
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-pill border font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:opacity-50 ${
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${
        checked
          ? 'border-emerald-600 bg-emerald-600 text-white'
          : 'border-[color:var(--border)] bg-[var(--bg)] text-[color:var(--text-2)]'
      }`}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${checked ? 'bg-white' : 'bg-[var(--text-3)]'}`} />
      {checked ? 'On' : 'Off'}
    </button>
  )
}

export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-pill border px-3 py-1.5 text-sm transition ${
        active
          ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
          : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
      }`}
    >
      {children}
    </button>
  )
}
