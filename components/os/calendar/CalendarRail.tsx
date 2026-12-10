'use client'

import Link from 'next/link'
import type { CalendarEvent, TaskWithWorkstream } from '@/lib/types'

export interface CalendarOption {
  key: string
  label: string
  colour: string
}

export type RailItem =
  | { kind: 'event'; at: number; allDay: boolean; event: CalendarEvent; colour: string }
  | { kind: 'task'; at: number; allDay: true; task: TaskWithWorkstream; colour: string }

function timeLabel(item: RailItem) {
  if (item.allDay) return item.kind === 'task' ? 'Due' : 'All day'
  return new Date(item.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function endLabel(item: RailItem) {
  if (item.kind !== 'event' || item.allDay) return null
  return new Date(item.event.end_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/**
 * The calendar's side rail: today's agenda with join buttons, which calendars
 * show, a project filter and Google sync state. Sits left of the grid on wide
 * screens and under it on phones.
 */
export default function CalendarRail({
  today,
  now,
  todayVisible,
  onJumpToday,
  onOpen,
  onJoinCall,
  options,
  hidden,
  onToggle,
  projects,
  projectFilter,
  onProjectFilter,
  googleConnected,
  lastSyncedAt,
  syncState,
  onSync,
}: {
  today: RailItem[]
  now: number
  todayVisible: boolean
  onJumpToday: () => void
  onOpen: (item: RailItem) => void
  onJoinCall: (roomId: string) => void
  options: CalendarOption[]
  hidden: Set<string>
  onToggle: (key: string) => void
  projects: Array<{ id: string; name: string }>
  projectFilter: string
  onProjectFilter: (id: string) => void
  googleConnected: boolean
  lastSyncedAt: string | null
  syncState: 'idle' | 'syncing' | 'synced'
  onSync: () => void
}) {
  const dateLine = new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <aside className="grid min-w-0 grid-cols-1 content-start gap-4" aria-label="Calendar sidebar">
      <section className="panel overflow-hidden">
        <header className="flex items-baseline justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="m-0 text-sm font-semibold">Today</h2>
            <p className="m-0 text-xs text-[var(--text-3)]">{dateLine}</p>
          </div>
          {todayVisible ? <span className="text-xs text-[var(--text-3)]">{today.length} on</span> : null}
        </header>
        {!todayVisible ? (
          <div className="px-4 py-4 text-sm text-[var(--text-2)]">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onJumpToday}>Back to today</button>
          </div>
        ) : today.length === 0 ? (
          <p className="m-0 px-4 py-4 text-sm text-[var(--text-3)]">Nothing booked today.</p>
        ) : (
          <ol className="m-0 list-none divide-y divide-[var(--border)] p-0">
            {today.map((item) => {
              const past = item.kind === 'event' && !item.allDay && new Date(item.event.end_at).getTime() < now
              const live = item.kind === 'event' && !item.allDay && item.at <= now && new Date(item.event.end_at).getTime() >= now
              const title = item.kind === 'event' ? item.event.title : item.task.title
              const end = endLabel(item)
              return (
                <li key={`${item.kind}-${item.kind === 'event' ? item.event.id : item.task.id}`} className={`flex gap-3 px-4 py-2.5 ${past ? 'opacity-55' : ''}`}>
                  <div className="w-11 shrink-0 pt-0.5 text-right text-xs tabular-nums text-[var(--text-3)]">
                    <div className={live ? 'font-semibold text-[var(--red-strong)]' : ''}>{live ? 'Now' : timeLabel(item)}</div>
                    {end ? <div>{end}</div> : null}
                  </div>
                  <span aria-hidden="true" className="w-[3px] shrink-0 rounded-full" style={{ background: item.colour }} />
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => onOpen(item)} className="block w-full truncate text-left text-sm font-medium text-[var(--text)] hover:underline">
                      {title}
                    </button>
                    {item.kind === 'event' ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {item.event.call_room_id && !past ? (
                          <button type="button" className="tag-chip accent" onClick={() => onJoinCall(item.event.call_room_id!)}>Join call</button>
                        ) : null}
                        {item.event.meet_link && !past ? (
                          <a className="tag-chip accent" href={item.event.meet_link} target="_blank" rel="noopener noreferrer">Join Meet</a>
                        ) : null}
                        {item.event.source === 'feed' ? <span className="tag-chip grey">Feed</span> : null}
                      </div>
                    ) : (
                      <div className="mt-1"><span className="tag-chip grey">Task</span></div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </section>

      <section className="panel px-4 py-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold">Calendars</h2>
          <Link href="/calendar/integrations" className="text-xs text-[var(--accent-strong)] hover:underline">Manage</Link>
        </div>
        <ul className="m-0 list-none space-y-0.5 p-0">
          {options.map((option) => (
            <li key={option.key}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-control px-1.5 py-1.5 text-sm hover:bg-[var(--surface-2)]">
                <input type="checkbox" className="sr-only" checked={!hidden.has(option.key)} onChange={() => onToggle(option.key)} />
                <span
                  aria-hidden="true"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border-2"
                  style={{ borderColor: option.colour, background: hidden.has(option.key) ? 'transparent' : option.colour }}
                >
                  {!hidden.has(option.key) ? (
                    <svg viewBox="0 0 16 16" className="h-3 w-3 text-white"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  ) : null}
                </span>
                <span className="truncate">{option.label}</span>
              </label>
            </li>
          ))}
        </ul>
        <label className="mt-3 block">
          <span className="field-label block">Project</span>
          <select value={projectFilter} onChange={(e) => onProjectFilter(e.target.value)} className="os-select w-full text-sm">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </section>

      <section className="panel flex items-center gap-2 px-4 py-2 text-xs text-[var(--text-3)]">
        <span className={`h-2 w-2 rounded-full ${googleConnected ? 'bg-[var(--green)]' : 'bg-[var(--amber)]'}`} aria-hidden="true" />
        <span className="mr-auto min-w-0 truncate">
          {googleConnected
            ? lastSyncedAt ? `Google synced ${new Date(lastSyncedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Google connected'
            : 'Google not connected'}
        </span>
        {googleConnected ? (
          <button type="button" className="btn btn-text btn-sm" onClick={onSync} disabled={syncState === 'syncing'}>
            {syncState === 'syncing' ? 'Syncing…' : syncState === 'synced' ? 'Synced' : 'Sync now'}
          </button>
        ) : null}
      </section>
    </aside>
  )
}
