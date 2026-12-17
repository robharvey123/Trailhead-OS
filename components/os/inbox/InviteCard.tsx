'use client'

import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { EmailLog } from '@/lib/types'
import type { InviteStatus, InviteView } from '@/lib/google/invite'

type Answer = Exclude<InviteStatus, 'needsAction'>

const INVITE_SUBJECT = /^(updated |new event: |)invitation( from google calendar)?:|^invitation\b/i

/** Cheap check before asking the server: an .ics / text/calendar attachment or an invite subject. */
export function looksLikeInvite(m: Pick<EmailLog, 'attachments' | 'subject' | 'direction'>): boolean {
  if (m.direction === 'outbound') return false
  const cal = (m.attachments ?? []).some(
    (a) => /calendar|ics/i.test(a.mime_type ?? '') || /\.ics$/i.test(a.filename ?? '')
  )
  return cal || INVITE_SUBJECT.test(m.subject ?? '')
}

const LABEL: Record<Answer, string> = { accepted: 'Going', tentative: 'Maybe', declined: 'Not going' }

function when(inv: InviteView): string {
  if (!inv.start) return ''
  const start = new Date(inv.start)
  const end = inv.end ? new Date(inv.end) : null
  if (inv.allDay) {
    const day = start.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    return `${day} · all day`
  }
  const day = start.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const t = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return end ? `${day} · ${t(start)} to ${t(end)}` : `${day} · ${t(start)}`
}

/**
 * Yes / Maybe / No for a calendar invite email. Answers through Google Calendar
 * (so the organiser gets the reply) and drops the event onto the OS calendar.
 */
export default function InviteCard({ messageId }: { messageId: string }) {
  const [invite, setInvite] = useState<InviteView | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<Answer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [justAnswered, setJustAnswered] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    setJustAnswered(false)
    apiFetch<{ invite: InviteView | null }>(`/api/gmail/invite/${encodeURIComponent(messageId)}`)
      .then((r) => alive && setInvite(r.invite))
      .catch(() => alive && setInvite(null))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [messageId])

  async function answer(response: Answer) {
    setSaving(response)
    setError(null)
    try {
      const r = await apiFetch<{ invite: InviteView }>(`/api/gmail/invite/${encodeURIComponent(messageId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response }),
      })
      setInvite(r.invite)
      setJustAnswered(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your answer')
    } finally {
      setSaving(null)
    }
  }

  if (loading) {
    return <div className="mb-3 h-[86px] animate-pulse rounded-md border border-[color:var(--border)] bg-[var(--surface-2)]" />
  }
  if (!invite || invite.method === 'REPLY') return null

  const answered = invite.status !== 'needsAction' ? (invite.status as Answer) : null
  const canAnswer = !invite.cancelled && !invite.isOrganizer && invite.method !== 'PUBLISH'

  return (
    <div className="mb-3 rounded-md border border-[color:var(--border)] bg-[var(--surface-2)] p-3">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-md border border-[color:var(--border)] bg-[var(--surface)] text-center leading-none">
          {invite.start ? (
            <>
              <span className="text-[10px] font-semibold uppercase text-[color:var(--accent-strong)]">
                {new Date(invite.start).toLocaleDateString('en-GB', { month: 'short', ...(invite.allDay ? { timeZone: 'UTC' } : {}) })}
              </span>
              <span className="text-[16px] font-bold">
                {new Date(invite.start).toLocaleDateString('en-GB', { day: 'numeric', ...(invite.allDay ? { timeZone: 'UTC' } : {}) })}
              </span>
            </>
          ) : (
            <span aria-hidden>📅</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className={`truncate font-semibold ${invite.cancelled ? 'line-through' : ''}`}>{invite.title}</div>
          <div className="text-[13px] text-[color:var(--text-2)]">
            {when(invite)}
            {invite.recurring ? ' · repeats' : ''}
          </div>
          {invite.location ? <div className="truncate text-[13px] text-[color:var(--text-3)]">{invite.location}</div> : null}
          {invite.organizer ? (
            <div className="truncate text-[12px] text-[color:var(--text-3)]">
              From {invite.organizer.name || invite.organizer.email}
            </div>
          ) : null}
        </div>
      </div>

      {invite.cancelled ? (
        <div className="mt-2 text-[13px] font-medium text-[color:var(--red-strong)]">This meeting was cancelled.</div>
      ) : invite.isOrganizer ? (
        <div className="mt-2 text-[13px] text-[color:var(--text-3)]">You organised this meeting.</div>
      ) : canAnswer ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-[color:var(--text-2)]">Going?</span>
          {(['accepted', 'tentative', 'declined'] as const).map((r) => (
            <button
              key={r}
              type="button"
              className={`btn btn-sm ${answered === r ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={answered === r}
              disabled={saving !== null}
              onClick={() => answer(r)}
            >
              {saving === r ? '…' : r === 'accepted' ? 'Yes' : r === 'tentative' ? 'Maybe' : 'No'}
            </button>
          ))}
          {answered ? (
            <span className="text-[12px] text-[color:var(--text-3)]">
              {justAnswered
                ? answered === 'declined'
                  ? 'Declined. Organiser told, removed from your calendar.'
                  : `${LABEL[answered]}. Organiser told, on your calendar.`
                : `You said: ${LABEL[answered]}`}
            </span>
          ) : null}
          <span className="ml-auto flex gap-2 text-[12px]">
            {invite.meetLink ? (
              <a href={invite.meetLink} target="_blank" rel="noopener noreferrer" className="underline">Join</a>
            ) : null}
            {invite.htmlLink ? (
              <a href={invite.htmlLink} target="_blank" rel="noopener noreferrer" className="underline">Google Calendar</a>
            ) : null}
          </span>
        </div>
      ) : null}
      {error ? <div className="mt-2 text-[12px] text-[color:var(--red-strong)]">{error}</div> : null}
    </div>
  )
}
