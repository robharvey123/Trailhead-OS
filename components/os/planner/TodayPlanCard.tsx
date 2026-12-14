'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { planDayAction } from '@/app/(os)/today/actions'
import type { DayPlanBlockRow, DayPlanRow } from '@/lib/planner/service'
import { durationLabel } from '@/lib/planner/settings'
import { BLOCK_STYLE, clock } from './blockStyle'

/**
 * Dashboard: what's on now and next from today's plan, or a button to make one.
 */
export default function TodayPlanCard({
  todayKey,
  nowIso,
  plan,
  blocks,
}: {
  todayKey: string
  nowIso: string
  plan: DayPlanRow | null
  blocks: DayPlanBlockRow[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const now = new Date(nowIso).getTime()

  function planToday() {
    startTransition(async () => {
      const res = await planDayAction(todayKey)
      if (res.error) toast.error(res.error)
      else toast.success(`Planned: ${res.blocks} block${res.blocks === 1 ? '' : 's'}`)
      router.refresh()
    })
  }

  const upcoming = blocks
    .filter((b) => b.status !== 'done' && b.kind !== 'lunch' && new Date(b.end_at).getTime() > now)
    .slice(0, 3)
  const salesLeft = blocks
    .filter((b) => b.kind === 'sales' && b.status !== 'done' && new Date(b.end_at).getTime() > now)
    .reduce((t, b) => t + (new Date(b.end_at).getTime() - Math.max(now, new Date(b.start_at).getTime())) / 60_000, 0)
  const overflow = plan?.overflow?.length ?? 0

  return (
    <section className="os-card min-w-0 p-4 sm:p-5">
      <header className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-sm font-semibold text-[var(--text)]">Today&apos;s plan</h2>
        {plan ? <Link href="/today" className="text-xs font-semibold text-[var(--text-3)] no-underline hover:text-[var(--accent-strong)]">Open my day</Link> : null}
      </header>

      {!plan ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-sm text-[var(--text-2)]">No plan yet. Lay out meetings, follow-ups, sales time and project blocks in one go.</p>
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={planToday}>{pending ? 'Planning…' : 'Plan my day'}</button>
        </div>
      ) : upcoming.length ? (
        <ul className="m-0 mt-3 list-none space-y-2 p-0">
          {upcoming.map((b) => {
            const live = new Date(b.start_at).getTime() <= now
            return (
              <li key={b.id} className="flex min-w-0 items-center gap-3">
                <span className={`h-8 w-1 shrink-0 rounded-full ${BLOCK_STYLE[b.kind].bar}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[13px] font-semibold text-[var(--text)]">{b.title}</p>
                  <p className="m-0 truncate text-xs text-[var(--text-3)]">
                    {live ? <span className="font-semibold text-[var(--red)]">Now</span> : clock(b.start_at)} to {clock(b.end_at)} · {BLOCK_STYLE[b.kind].label}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="m-0 mt-2 text-sm text-[var(--text-2)]">Nothing left on today&apos;s plan.</p>
      )}

      {plan && (salesLeft > 0 || overflow) ? (
        <p className="m-0 mt-3 text-xs text-[var(--text-3)]">
          {salesLeft > 0 ? `${durationLabel(Math.round(salesLeft))} of sales time left` : null}
          {salesLeft > 0 && overflow ? ' · ' : null}
          {overflow ? `${overflow} follow-up${overflow === 1 ? '' : 's'} didn't fit` : null}
        </p>
      ) : null}
    </section>
  )
}
