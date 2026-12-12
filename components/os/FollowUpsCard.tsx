'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { bulkUpdateTasks } from '@/app/(os)/my-work/actions'
import { BellIcon, PushNudge, ReminderChip, SnoozeButton } from '@/components/os/crm/Reminders'
import type { ReminderRow } from '@/lib/db/engagement-tasks'

/**
 * Dashboard: follow-ups due now and over the next week. Tick to finish,
 * Snooze to push it on. Hidden when there are none.
 */
export default function FollowUpsCard({ reminders, now }: { reminders: ReminderRow[]; now: string }) {
  const router = useRouter()
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const nowMs = new Date(now).getTime()
  const rows = reminders.filter((r) => !hidden.has(r.id))
  if (!reminders.length) return null
  const dueCount = rows.filter((r) => new Date(r.remind_at).getTime() <= nowMs).length

  async function done(r: ReminderRow) {
    setHidden((h) => new Set(h).add(r.id))
    const res = await bulkUpdateTasks([r.id], { status: 'done' })
    if (res.error) {
      setHidden((h) => { const n = new Set(h); n.delete(r.id); return n })
      toast.error(res.error)
      return
    }
    toast.success(`Done: ${r.title}`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          setHidden((h) => { const n = new Set(h); n.delete(r.id); return n })
          await bulkUpdateTasks([r.id], { status: 'backlog' })
          router.refresh()
        },
      },
    })
    router.refresh()
  }

  return (
    <section className="os-card min-w-0 overflow-visible">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--text)]">
          <BellIcon className="h-4 w-4 text-[color:var(--accent-strong)]" />
          Follow-ups
          {dueCount ? <span className="tag-chip red">{dueCount} due</span> : null}
        </h2>
        <Link href="/tasks" className="text-xs font-semibold text-[color:var(--text-3)] no-underline hover:text-[color:var(--accent-strong)]">All tasks</Link>
      </header>
      <div className="px-4 pb-4 pt-2 sm:px-5">
        {rows.length ? (
          <ul className="m-0 list-none divide-y divide-[var(--border)] p-0">
            {rows.map((r) => {
              const who = r.contact ?? r.account
              const href = r.contact ? `/crm/contacts/${r.contact.id}` : r.account ? `/crm/accounts/${r.account.id}` : `/my-work/${r.id}`
              return (
                <li key={r.id} className="flex items-start gap-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => void done(r)}
                    aria-label={`Mark ${r.title} done`}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-[var(--border-light)] hover:border-[var(--green)] hover:bg-[var(--green-dim)]"
                  />
                  <div className="min-w-0 flex-1">
                    <Link href={href} className="text-sm font-medium text-[var(--text)] no-underline [overflow-wrap:anywhere] hover:text-[var(--accent-strong)]">
                      {r.title}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-3)]">
                      {who ? <span>{who.name}</span> : null}
                      <ReminderChip remindAt={r.remind_at} />
                    </div>
                  </div>
                  <SnoozeButton taskId={r.id} remindAt={r.remind_at} />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--text-3)]">All caught up.</p>
        )}
        <PushNudge />
      </div>
    </section>
  )
}
