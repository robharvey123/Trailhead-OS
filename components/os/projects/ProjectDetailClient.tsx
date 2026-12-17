'use client'

import DriveFilesPanel, { type DriveScope } from '@/components/os/DriveFilesPanel'
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import PageHeader from '@/components/ui/PageHeader'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import TimeLedger, { type TimeLedgerEngagement } from '@/components/time/TimeLedger'
import StartTimerButton from '@/components/time/StartTimerButton'
import LogTimeButton from '@/components/time/LogTimeButton'
import LinkedRfis from '@/components/rfi/admin/LinkedRfis'
import EndProjectDialog from '@/components/projects/EndProjectDialog'
import EngagementPicker, { type EngagementOption } from '@/components/projects/EngagementPicker'
import EngagementTasksClient from '@/app/(os)/engagements/[id]/tasks/EngagementTasksClient'
import { TONE_TEXT } from '@/components/os/engagements/EngagementsClient'
import { ProgressBar } from '@/components/os/projects/ProjectListClient'
import RetainerLinkList from '@/components/os/RetainerLinkList'
import type { RetainerLinkRow } from '@/lib/retainers/link-list'
import {
  deleteMilestone,
  deletePhase,
  reopenProject,
  saveMilestone,
  savePhase,
  setProjectEngagement,
  setProjectStatus,
} from '@/app/(os)/projects/records/[id]/actions'
import { fmtHours, shortDate } from '@/lib/engagements/view'
import { PROJECT_STATUS_LABEL, PROJECT_STATUS_TONE, milestoneState, nextMilestone, planAxis, timelineState } from '@/lib/projects/view'
import type { EngagementTaskWithRelations, ProjectMilestone, ProjectPhase, TimeEntryLedgerRow } from '@/lib/types'

type Tab = 'plan' | 'tasks' | 'time' | 'meetings' | 'files' | 'details'
const TABS: Tab[] = ['plan', 'tasks', 'time', 'meetings', 'files', 'details']

export type ProjectHeader = {
  id: string
  name: string
  description: string | null
  brief: string | null
  status: string
  owner: string | null
  start_date: string | null
  end_date: string | null
  estimated_end_date: string | null
  ended_at: string | null
  ended_reason: string | null
  client: { id: string; name: string } | null
  /** The client comes from the linked engagement, not the project. */
  clientFromEngagement: boolean
}

/** The commercial side of a linked engagement, shown read-only on the project. */
export type ProjectEngagementInfo = {
  id: string
  code: string | null
  name: string
  status: string
  engagement_type: string
  included_hours_monthly: number | null
  retainer_amount_monthly: number | null
  day_rate: number | null
  currency: string | null
  end_client: { id: string; name: string } | null
}

function money(n: number | null, currency: string | null): string | null {
  if (n == null) return null
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP', maximumFractionDigits: 0 }).format(Number(n))
  } catch {
    return `${currency || 'GBP'} ${Math.round(Number(n))}`
  }
}

function Card({ title, action, children, flush = false }: { title: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="os-card overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="text-sm font-semibold text-[color:var(--text)]">{title}</h2>
        {action}
      </header>
      <div className={flush ? 'mt-3' : 'px-5 pb-5 pt-3'}>{children}</div>
    </section>
  )
}

function Stat({ label, children, sub, onClick }: { label: string; children: ReactNode; sub?: ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="os-card block px-4 py-3.5 text-left transition sm:px-5 sm:py-4 hover:bg-[var(--surface-2)]">
      <p className="text-xs font-medium text-[color:var(--text-3)]">{label}</p>
      <div className="mt-1.5">{children}</div>
      {sub ? <div className="mt-1 text-xs text-[color:var(--text-3)]">{sub}</div> : null}
    </button>
  )
}

const linkBtn = 'text-xs font-semibold text-[color:var(--accent-strong)]'

export default function ProjectDetailClient({
  project: p,
  phases,
  milestones,
  milestoneDependentCounts,
  engagement,
  engagementInfo = null,
  retainers = [],
  engagements,
  tasks,
  minutesByTask,
  people,
  timeEntries,
  imports,
  isAdmin,
  today,
  detailsPanel,
  meetingsPanel = null,
  driveEnabled = false,
  driveRelated = [],
  meetingCount = 0,
}: {
  project: ProjectHeader
  phases: ProjectPhase[]
  milestones: ProjectMilestone[]
  milestoneDependentCounts: Record<string, number>
  engagement: TimeLedgerEngagement | null
  /** Read-only commercials of the linked engagement (null when standalone). */
  engagementInfo?: ProjectEngagementInfo | null
  /** Retainers billing for this project or its engagement. */
  retainers?: RetainerLinkRow[]
  engagements: EngagementOption[]
  tasks: EngagementTaskWithRelations[]
  minutesByTask: Record<string, number>
  people: Array<{ id: string; name: string }>
  timeEntries: TimeEntryLedgerRow[]
  imports: Array<{ id: string; source_filename: string; status: string; task_count_committed: number | null; created_at: string }>
  isAdmin: boolean
  today: string
  detailsPanel: ReactNode
  meetingsPanel?: ReactNode
  /** Google Drive storage is set up: show the project's Drive folder on Files. */
  driveEnabled?: boolean
  /** The client's (account, engagement, people) folders, as chips on the Drive panel. */
  driveRelated?: DriveScope[]
  meetingCount?: number
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const raw = searchParams.get('tab')
  const [tab, setTabState] = useState<Tab>(raw && (TABS as string[]).includes(raw) ? (raw as Tab) : 'plan')
  const [menuOpen, setMenuOpen] = useState(false)
  const [endOpen, setEndOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const menuRef = useRef<HTMLDivElement | null>(null)

  function setTab(next: Tab) {
    setTabState(next)
    setError('')
    const q = new URLSearchParams(window.location.search)
    if (next === 'plan') q.delete('tab')
    else q.set('tab', next)
    const qs = q.toString()
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname)
  }

  useEffect(() => {
    if (!menuOpen) return
    const close = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  function run(fn: () => Promise<{ error?: string }>, after?: () => void) {
    setError('')
    startTransition(async () => {
      const res = await fn()
      if (res.error) {
        setError(res.error)
        return
      }
      after?.()
      router.refresh()
    })
  }

  // ── Derived ──────────────────────────────────────────────────
  const ended = p.status === 'completed' || p.status === 'cancelled'
  const openTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length
  const doneTasks = tasks.filter((t) => t.status === 'done').length
  const end = p.end_date ?? p.estimated_end_date
  const timeline = timelineState(p.start_date, end, today, ended)
  const next = nextMilestone(milestones)
  const nextState = next ? milestoneState(next, today) : null
  const minutes = timeEntries.reduce((s, t) => s + (t.duration_minutes ?? 0), 0)
  const monthStart = today.slice(0, 7)
  const minutesThisMonth = timeEntries.filter((t) => (t.entry_date ?? '').startsWith(monthStart)).reduce((s, t) => s + (t.duration_minutes ?? 0), 0)
  const axis = useMemo(
    () => planAxis({ projectStart: p.start_date, projectEnd: end, phases, milestones: milestones.map((m) => ({ id: m.id, due_date: m.due_date ?? m.date })), today }),
    [p.start_date, end, phases, milestones, today]
  )

  // ── Phase editing ────────────────────────────────────────────
  const [phaseEdit, setPhaseEdit] = useState<{ id?: string; name: string; start_date: string; end_date: string } | null>(null)
  function submitPhase() {
    if (!phaseEdit) return
    run(
      () => savePhase({ projectId: p.id, id: phaseEdit.id, name: phaseEdit.name, start_date: phaseEdit.start_date || null, end_date: phaseEdit.end_date || null }),
      () => setPhaseEdit(null)
    )
  }
  const [removePhase, setRemovePhase] = useState<ProjectPhase | null>(null)

  // ── Milestone editing ────────────────────────────────────────
  const [msEdit, setMsEdit] = useState<{ id?: string; title: string; due_date: string } | null>(null)
  function submitMilestone() {
    if (!msEdit) return
    run(() => saveMilestone({ projectId: p.id, id: msEdit.id, title: msEdit.title, due_date: msEdit.due_date }), () => setMsEdit(null))
  }
  const [removeMs, setRemoveMs] = useState<ProjectMilestone | null>(null)

  // ── Engagement link ──────────────────────────────────────────
  const [changingEng, setChangingEng] = useState(false)
  const [engPick, setEngPick] = useState(engagement?.id ?? '')

  async function doDelete() {
    try {
      await apiFetch(`/api/projects/${p.id}?hard=true`, { method: 'DELETE' })
      router.push('/projects')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the project')
      setDeleteOpen(false)
    }
  }

  const menuItem = 'block w-full cursor-pointer rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] text-[var(--text)] no-underline enabled:hover:bg-[var(--surface-2)] hover:bg-[var(--surface-2)]'
  const tabs: Array<{ value: Tab; label: string; count?: number; hidden?: boolean }> = [
    { value: 'plan', label: 'Plan' },
    { value: 'tasks', label: 'Tasks', count: openTasks },
    { value: 'time', label: 'Time' },
    { value: 'meetings', label: 'Meetings', count: meetingCount || undefined, hidden: !meetingsPanel },
    { value: 'files', label: 'Files & requests', hidden: !isAdmin },
    { value: 'details', label: 'Details', hidden: !isAdmin },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/projects', label: 'Projects' }}
        title={p.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`status-badge status-${PROJECT_STATUS_TONE[p.status] ?? 'grey'}`}>{PROJECT_STATUS_LABEL[p.status] ?? p.status}</span>
            {engagement ? (
              <Link href={`/engagements/${engagement.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                {engagement.code ? <span className="os-mono text-xs">{engagement.code}</span> : engagement.name}
              </Link>
            ) : (
              <span className="text-[color:var(--text-3)]" title="Not under an engagement. Time and tasks stay on the project.">
                Standalone
              </span>
            )}
            {p.client ? (
              <>
                <span className="text-[color:var(--text-3)]" aria-hidden>
                  ·
                </span>
                <span>{p.client.name}</span>
              </>
            ) : null}
            {p.owner ? <span className="text-[color:var(--text-3)]">led by {p.owner}</span> : null}
          </span>
        }
        actions={
          <>
            {!ended ? <StartTimerButton projectId={p.id} engagementId={engagement?.id ?? null} accountId={p.client?.id ?? null} label="Start timer" /> : null}
            <LogTimeButton projectId={p.id} engagementId={engagement?.id ?? null} label="Log time" />
            {isAdmin ? (
              <div className="relative" ref={menuRef}>
                <button className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="More actions" onClick={() => setMenuOpen((v) => !v)}>
                  ⋯
                </button>
                {menuOpen ? (
                  <div role="menu" className="absolute right-0 top-[calc(100%+4px)] z-[41] min-w-[210px] overflow-hidden rounded-control border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-lg)]">
                    <button role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); setTab('details') }}>
                      Edit details
                    </button>
                    <Link role="menuitem" className={menuItem} href={`/projects/records/${p.id}/import-roadmap`}>
                      Import a roadmap
                    </Link>
                    {!ended ? (
                      <>
                        <div className="my-1 h-px bg-[var(--border)]" />
                        <div className="os-label px-2.5 pb-1 pt-1.5">Set status</div>
                        {(['planning', 'active', 'on_hold'] as const)
                          .filter((s) => s !== p.status)
                          .map((s) => (
                            <button key={s} role="menuitem" className={menuItem} disabled={pending} onClick={() => { setMenuOpen(false); run(() => setProjectStatus(p.id, s)) }}>
                              {PROJECT_STATUS_LABEL[s]}
                            </button>
                          ))}
                        <button role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); setEndOpen(true) }}>
                          End project…
                        </button>
                      </>
                    ) : (
                      <button role="menuitem" className={menuItem} disabled={pending} onClick={() => { setMenuOpen(false); run(() => reopenProject(p.id)) }}>
                        Reopen project
                      </button>
                    )}
                    <div className="my-1 h-px bg-[var(--border)]" />
                    <button role="menuitem" className={`${menuItem} text-[var(--red-strong)]!`} onClick={() => { setMenuOpen(false); setDeleteOpen(true) }}>
                      Delete project
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        }
      />

      {ended ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[color:var(--text-2)]">
          <span>
            {p.status === 'completed' ? 'Completed' : 'Cancelled'} {shortDate(p.ended_at)}
            {p.ended_reason ? `: ${p.ended_reason}` : ''}
          </span>
          {isAdmin ? (
            <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => run(() => reopenProject(p.id))} title="Sets the project active again. Tasks cancelled when it ended stay cancelled.">
              Reopen
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat label="Progress" onClick={() => setTab('tasks')} sub={openTasks ? `${openTasks} open` : tasks.length ? 'All tasks done' : 'No tasks yet'}>
          <div className="max-w-none [&>div]:max-w-none">
            <ProgressBar done={doneTasks} total={tasks.length} />
          </div>
        </Stat>
        <Stat
          label="Next milestone"
          onClick={() => setTab('plan')}
          sub={nextState ? <span className={TONE_TEXT[nextState.tone]}>{next ? `${shortDate(next.due_date)} · ` : ''}{nextState.note}</span> : `${milestones.filter((m) => m.status === 'achieved').length} of ${milestones.length} achieved`}
        >
          <span className="block truncate text-lg font-semibold text-[color:var(--text)]">{next ? next.title : milestones.length ? 'All done' : 'None set'}</span>
        </Stat>
        <Stat label="Timeline" onClick={() => setTab(isAdmin ? 'details' : 'plan')} sub={timeline.note ? <span className={TONE_TEXT[timeline.tone]}>{timeline.note}</span> : null}>
          <span className="block text-lg font-semibold text-[color:var(--text)]">{timeline.label}</span>
          {timeline.pct !== null ? (
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-pill bg-[var(--surface-3)]">
              <span className={`block h-full rounded-pill ${timeline.tone === 'late' ? 'bg-[var(--red)]' : 'bg-[var(--accent)]'}`} style={{ width: `${timeline.pct}%` }} />
            </span>
          ) : null}
        </Stat>
        <Stat label="Time logged" onClick={() => setTab('time')} sub={`${fmtHours(minutesThisMonth / 60)}h this month${engagement ? '' : ' · not billed'}`}>
          <span className="text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">{fmtHours(minutes / 60)}h</span>
        </Stat>
      </div>

      <div className="os-card overflow-hidden">
        <nav className="flex gap-1 overflow-x-auto border-b border-[color:var(--border)] px-4 pt-2" aria-label="Project sections">
          {tabs
            .filter((t) => !t.hidden)
            .map((t) => {
              const active = tab === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[color:var(--text)] text-[color:var(--text)]' : 'border-transparent text-[color:var(--text-3)] hover:text-[color:var(--text)]'
                  }`}
                >
                  {t.label}
                  {t.count ? <span className="rounded-chip bg-[var(--surface-2)] px-2 py-0.5 text-[11px] tabular-nums text-[color:var(--text-2)]">{t.count}</span> : null}
                </button>
              )
            })}
        </nav>

        {error ? <p className="border-b border-[color:var(--border)] bg-[var(--red-dim)] px-5 py-2 text-xs text-[color:var(--red-strong)]">{error}</p> : null}

        <div className={tab === 'details' ? 'bg-[var(--surface)] p-4 sm:p-6' : 'p-4 sm:p-6'}>
          {/* PLAN */}
          {tab === 'plan' ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0 space-y-5">
                {axis ? (
                  <Card title="Plan">
                    <div className="relative">
                      {/* Month ticks */}
                      <div className="relative ml-[9.5rem] h-5 border-b border-[color:var(--border)] text-[11px] text-[color:var(--text-3)]">
                        <span className="absolute left-0">{shortDate(axis.start, { year: false })}</span>
                        {axis.months.map((m) => (
                          <span key={`${m.label}-${m.left}`} className="absolute -translate-x-1/2" style={{ left: `${m.left}%` }}>
                            {m.left > 9 && m.left < 91 ? m.label : ''}
                          </span>
                        ))}
                        <span className="absolute right-0">{shortDate(axis.end, { year: false })}</span>
                      </div>
                      <div className="relative">
                        {phases.map((ph) => {
                          const pos = axis.phases[ph.id]
                          const current = ph.start_date && ph.end_date && ph.start_date <= today && today <= ph.end_date
                          return (
                            <div key={ph.id} className="flex items-center border-b border-[color:var(--border)] py-2 last:border-b-0">
                              <span className="w-[9.5rem] shrink-0 truncate pr-3 text-[13px] text-[color:var(--text)]" title={ph.name}>
                                {ph.name}
                              </span>
                              <span className="relative h-5 flex-1">
                                {pos ? (
                                  <span
                                    className={`absolute top-0.5 h-4 rounded-pill ${current ? 'bg-[var(--accent)]' : ph.end_date && ph.end_date < today ? 'bg-[var(--border-light)]' : 'bg-[var(--accent-dim)] ring-1 ring-inset ring-[color:var(--accent)]'}`}
                                    style={{ left: `${pos.left}%`, width: `${pos.width}%` }}
                                    title={`${shortDate(ph.start_date)} to ${shortDate(ph.end_date)}`}
                                  />
                                ) : (
                                  <span className="absolute top-0.5 text-[11px] text-[color:var(--text-3)]">No dates</span>
                                )}
                              </span>
                            </div>
                          )
                        })}
                        {milestones.length ? (
                          <div className="flex items-center py-2">
                            <span className="w-[9.5rem] shrink-0 pr-3 text-[13px] text-[color:var(--text-3)]">Milestones</span>
                            <span className="relative h-5 flex-1">
                              {milestones.map((m) => {
                                const left = axis.milestones[m.id]
                                const tone = m.status === 'achieved' ? 'bg-[var(--green)]' : m.status === 'missed' || (m.due_date < today && m.status === 'pending') ? 'bg-[var(--red)]' : 'bg-[var(--navy)]'
                                return (
                                  <span
                                    key={m.id}
                                    className={`absolute top-1 h-3 w-3 -translate-x-1/2 rotate-45 ${tone}`}
                                    style={{ left: `${left}%` }}
                                    title={`${m.title}, ${shortDate(m.due_date)}`}
                                  />
                                )
                              })}
                            </span>
                          </div>
                        ) : null}
                        {axis.today !== null ? (
                          <span className="pointer-events-none absolute bottom-0 top-0 ml-[9.5rem] w-[calc(100%-9.5rem)]">
                            <span className="absolute bottom-0 top-0 w-px bg-[var(--red)]" style={{ left: `${axis.today}%` }} />
                            <span className="absolute -top-0.5 -translate-x-1/2 rounded-chip bg-[var(--red)] px-1.5 text-[10px] font-semibold text-[color:var(--bg)]" style={{ left: `${axis.today}%` }}>
                              Today
                            </span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                ) : null}

                <Card
                  title={`Milestones${milestones.length ? ` · ${milestones.filter((m) => m.status === 'achieved').length}/${milestones.length}` : ''}`}
                  flush
                  action={isAdmin && !msEdit ? <button type="button" className={linkBtn} onClick={() => setMsEdit({ title: '', due_date: '' })}>Add milestone</button> : null}
                >
                  <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
                    {milestones.map((m) => {
                      const st = milestoneState(m, today)
                      if (msEdit?.id === m.id) {
                        return (
                          <li key={m.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                            <input className="os-input min-w-[12rem] flex-1 px-2 py-1 text-sm" value={msEdit.title} onChange={(ev) => setMsEdit({ ...msEdit, title: ev.target.value })} autoFocus />
                            <input type="date" className="os-input px-2 py-1 text-sm" value={msEdit.due_date} onChange={(ev) => setMsEdit({ ...msEdit, due_date: ev.target.value })} />
                            <button className="btn btn-primary btn-sm" disabled={pending} onClick={submitMilestone}>Save</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setMsEdit(null)}>Cancel</button>
                          </li>
                        )
                      }
                      return (
                        <li key={m.id} className="group flex items-center gap-3 px-5 py-2.5">
                          <button
                            type="button"
                            disabled={!isAdmin || pending}
                            onClick={() => run(() => saveMilestone({ projectId: p.id, id: m.id, status: m.status === 'achieved' ? 'pending' : 'achieved' }))}
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-pill border-2 text-[11px] font-bold ${m.status === 'achieved' ? 'border-[color:var(--green)] bg-[var(--green)] text-[color:var(--bg)]' : m.status === 'missed' ? 'border-[color:var(--red)] text-[color:var(--red-strong)]' : 'border-[color:var(--border-light)] text-transparent hover:border-[color:var(--green)]'}`}
                            aria-label={m.status === 'achieved' ? `Mark ${m.title} not achieved` : `Mark ${m.title} achieved`}
                          >
                            {m.status === 'achieved' ? '✓' : m.status === 'missed' ? '!' : '✓'}
                          </button>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-sm ${m.status === 'achieved' ? 'text-[color:var(--text-3)] line-through' : 'text-[color:var(--text)]'}`}>{m.title}</span>
                            {milestoneDependentCounts[m.id] ? <span className="block text-xs text-[color:var(--text-3)]">{milestoneDependentCounts[m.id]} linked task{milestoneDependentCounts[m.id] === 1 ? '' : 's'}</span> : null}
                          </span>
                          <span className="shrink-0 text-right text-xs">
                            <span className="block text-[color:var(--text)]">{shortDate(m.due_date)}</span>
                            {st.note && st.tone !== 'muted' && m.status !== 'achieved' ? <span className={`block ${TONE_TEXT[st.tone]}`}>{st.note}</span> : null}
                          </span>
                          {isAdmin ? (
                            <span className="flex shrink-0 gap-1 sm:opacity-0 sm:group-hover:opacity-100">
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMsEdit({ id: m.id, title: m.title, due_date: m.due_date })}>Edit</button>
                              {m.status === 'pending' ? (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => run(() => saveMilestone({ projectId: p.id, id: m.id, status: 'missed' }))}>Missed</button>
                              ) : null}
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoveMs(m)} aria-label={`Delete ${m.title}`}>✕</button>
                            </span>
                          ) : null}
                        </li>
                      )
                    })}
                    {msEdit && !msEdit.id ? (
                      <li className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                        <input className="os-input min-w-[12rem] flex-1 px-2 py-1 text-sm" placeholder="e.g. Staging sign-off" value={msEdit.title} onChange={(ev) => setMsEdit({ ...msEdit, title: ev.target.value })} autoFocus />
                        <input type="date" className="os-input px-2 py-1 text-sm" value={msEdit.due_date} onChange={(ev) => setMsEdit({ ...msEdit, due_date: ev.target.value })} />
                        <button className="btn btn-primary btn-sm" disabled={pending} onClick={submitMilestone}>Add</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setMsEdit(null)}>Cancel</button>
                      </li>
                    ) : null}
                    {milestones.length === 0 && !msEdit ? <li className="px-5 py-4 text-sm text-[color:var(--text-3)]">No milestones yet. Add the dates the client cares about: sign-offs, launches, handovers.</li> : null}
                  </ul>
                </Card>

                <Card
                  title="Phases"
                  flush
                  action={isAdmin && !phaseEdit ? <button type="button" className={linkBtn} onClick={() => setPhaseEdit({ name: '', start_date: '', end_date: '' })}>Add phase</button> : null}
                >
                  <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
                    {phases.map((ph, i) => {
                      if (phaseEdit?.id === ph.id) {
                        return (
                          <li key={ph.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                            <input className="os-input min-w-[10rem] flex-1 px-2 py-1 text-sm" value={phaseEdit.name} onChange={(ev) => setPhaseEdit({ ...phaseEdit, name: ev.target.value })} autoFocus />
                            <input type="date" className="os-input px-2 py-1 text-sm" value={phaseEdit.start_date} onChange={(ev) => setPhaseEdit({ ...phaseEdit, start_date: ev.target.value })} aria-label="Start" />
                            <input type="date" className="os-input px-2 py-1 text-sm" value={phaseEdit.end_date} onChange={(ev) => setPhaseEdit({ ...phaseEdit, end_date: ev.target.value })} aria-label="End" />
                            <button className="btn btn-primary btn-sm" disabled={pending} onClick={submitPhase}>Save</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setPhaseEdit(null)}>Cancel</button>
                          </li>
                        )
                      }
                      const current = ph.start_date && ph.end_date && ph.start_date <= today && today <= ph.end_date
                      const done = ph.end_date && ph.end_date < today
                      return (
                        <li key={ph.id} className="group flex items-center gap-3 px-5 py-2.5">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-[var(--surface-2)] text-[11px] font-semibold tabular-nums text-[color:var(--text-2)]">{i + 1}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-[color:var(--text)]">{ph.name}</span>
                            <span className="block text-xs text-[color:var(--text-3)]">
                              {ph.start_date || ph.end_date ? `${shortDate(ph.start_date, { year: false }) || '?'} to ${shortDate(ph.end_date) || '?'}` : 'No dates'}
                            </span>
                          </span>
                          {current ? <span className="status-badge status-accent">Now</span> : done ? <span className="text-xs text-[color:var(--text-3)]">Done</span> : null}
                          {isAdmin ? (
                            <span className="flex shrink-0 gap-1 sm:opacity-0 sm:group-hover:opacity-100">
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhaseEdit({ id: ph.id, name: ph.name, start_date: ph.start_date ?? '', end_date: ph.end_date ?? '' })}>Edit</button>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemovePhase(ph)} aria-label={`Delete ${ph.name}`}>✕</button>
                            </span>
                          ) : null}
                        </li>
                      )
                    })}
                    {phaseEdit && !phaseEdit.id ? (
                      <li className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                        <input className="os-input min-w-[10rem] flex-1 px-2 py-1 text-sm" placeholder="e.g. Discovery" value={phaseEdit.name} onChange={(ev) => setPhaseEdit({ ...phaseEdit, name: ev.target.value })} autoFocus />
                        <input type="date" className="os-input px-2 py-1 text-sm" value={phaseEdit.start_date} onChange={(ev) => setPhaseEdit({ ...phaseEdit, start_date: ev.target.value })} aria-label="Start" />
                        <input type="date" className="os-input px-2 py-1 text-sm" value={phaseEdit.end_date} onChange={(ev) => setPhaseEdit({ ...phaseEdit, end_date: ev.target.value })} aria-label="End" />
                        <button className="btn btn-primary btn-sm" disabled={pending} onClick={submitPhase}>Add</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setPhaseEdit(null)}>Cancel</button>
                      </li>
                    ) : null}
                    {phases.length === 0 && !phaseEdit ? <li className="px-5 py-4 text-sm text-[color:var(--text-3)]">No phases yet. Break the work into stages to see it on the plan.</li> : null}
                  </ul>
                </Card>
              </div>

              <aside className="min-w-0 space-y-5">
                <Card
                  title="Engagement"
                  action={isAdmin && !changingEng ? <button type="button" className={linkBtn} onClick={() => setChangingEng(true)}>{engagement ? 'Change' : 'Link'}</button> : null}
                >
                  {changingEng ? (
                    <div className="space-y-2">
                      <EngagementPicker engagements={engagements} value={engPick} onChange={setEngPick} disabled={pending} />
                      <p className="text-xs text-[color:var(--text-3)]">The project takes the engagement&apos;s client, and its tasks and unlinked time move under it.</p>
                      <div className="flex flex-wrap gap-2">
                        <button className="btn btn-primary btn-sm" disabled={pending || !engPick || engPick === engagement?.id} onClick={() => run(() => setProjectEngagement(p.id, engPick), () => setChangingEng(false))}>Save</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => { setChangingEng(false); setEngPick(engagement?.id ?? '') }}>Cancel</button>
                        {engagement ? (
                          <button
                            className="btn btn-ghost btn-sm ml-auto text-[var(--red-strong)]!"
                            disabled={pending}
                            title="Make this a standalone project. Logged time stays on the engagement."
                            onClick={() => run(() => setProjectEngagement(p.id, ''), () => { setChangingEng(false); setEngPick('') })}
                          >
                            Unlink
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : engagement ? (
                    <div className="space-y-3">
                      <Link href={`/engagements/${engagement.id}`} className="block rounded-control border border-[color:var(--border)] px-3 py-2.5 hover:bg-[var(--surface-2)]">
                        <span className="block text-sm font-semibold text-[color:var(--text)]">{engagement.name}</span>
                        <span className="block text-xs text-[color:var(--text-3)]">
                          {[engagement.code, engagementInfo?.end_client?.name ?? null].filter(Boolean).join(' · ') || 'Internal'}
                        </span>
                      </Link>
                      {engagementInfo ? (
                        <dl className="space-y-1.5 text-sm">
                          {engagementInfo.retainer_amount_monthly != null ? (
                            <div className="flex justify-between gap-3">
                              <dt className="text-[color:var(--text-3)]">Retainer</dt>
                              <dd className="text-[color:var(--text)]">{money(engagementInfo.retainer_amount_monthly, engagementInfo.currency)} a month</dd>
                            </div>
                          ) : null}
                          {engagementInfo.included_hours_monthly != null ? (
                            <div className="flex justify-between gap-3">
                              <dt className="text-[color:var(--text-3)]">Hours included</dt>
                              <dd className="text-[color:var(--text)]">{fmtHours(engagementInfo.included_hours_monthly)}h a month</dd>
                            </div>
                          ) : null}
                          {engagementInfo.day_rate != null ? (
                            <div className="flex justify-between gap-3">
                              <dt className="text-[color:var(--text-3)]">Day rate</dt>
                              <dd className="text-[color:var(--text)]">{money(engagementInfo.day_rate, engagementInfo.currency)}</dd>
                            </div>
                          ) : null}
                        </dl>
                      ) : null}
                      <p className="text-xs text-[color:var(--text-3)]">Rates, hours and invoicing live on the engagement. Time and tasks here roll up to it.</p>
                    </div>
                  ) : (
                    <p className="text-sm text-[color:var(--text-3)]">Standalone project. Time and tasks stay here and don&apos;t count against any engagement allowance or invoice.</p>
                  )}
                  {retainers.length > 0 && !changingEng ? (
                    <div className="mt-4 space-y-1.5">
                      <span className="os-label block">Retainers</span>
                      <RetainerLinkList rows={retainers} empty="" flush={false} />
                    </div>
                  ) : null}
                </Card>

                <Card title="About" action={isAdmin ? <button type="button" className={linkBtn} onClick={() => setTab('details')}>Edit</button> : null}>
                  {p.description ? <p className="text-sm text-[color:var(--text-2)]">{p.description}</p> : null}
                  {p.brief ? <p className="mt-2 line-clamp-6 whitespace-pre-line text-xs text-[color:var(--text-3)]">{p.brief}</p> : null}
                  {!p.description && !p.brief ? <p className="text-sm text-[color:var(--text-3)]">No summary yet.</p> : null}
                  <dl className="mt-3 space-y-1.5 border-t border-[color:var(--border)] pt-3 text-sm">
                    <div className="flex justify-between gap-3">
                      <dt className="text-[color:var(--text-3)]">Owner</dt>
                      <dd className="text-[color:var(--text)]">{p.owner || 'Unassigned'}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-[color:var(--text-3)]">Client</dt>
                      <dd className="text-right text-[color:var(--text)]" title={p.clientFromEngagement ? 'From the engagement' : undefined}>{p.client?.name ?? (engagement ? 'Internal' : '-')}</dd>
                    </div>
                    {p.estimated_end_date && p.estimated_end_date !== p.end_date ? (
                      <div className="flex justify-between gap-3">
                        <dt className="text-[color:var(--text-3)]">Forecast end</dt>
                        <dd className="text-[color:var(--text)]">{shortDate(p.estimated_end_date)}</dd>
                      </div>
                    ) : null}
                  </dl>
                </Card>
              </aside>
            </div>
          ) : null}

          {/* TASKS */}
          {tab === 'tasks' ? (
            <EngagementTasksClient
              engagementId={engagement?.id ?? null}
              projectId={p.id}
              initialTasks={tasks}
              minutesByTask={minutesByTask}
              people={people}
              backHref={`/projects/records/${p.id}?tab=tasks`}
              phases={phases.map((ph) => ({ id: ph.id, name: ph.name }))}
            />
          ) : null}

          {/* TIME */}
          {tab === 'time' ? (
            <TimeLedger
              rows={timeEntries}
              scope={{ project_id: p.id, engagement_id: engagement?.id ?? undefined }}
              engagement={engagement}
              noEngagementNote={engagement ? null : "Standalone project: time here isn't billed or counted against an engagement allowance. Link an engagement on the Plan tab if it should be."}
            />
          ) : null}

          {/* MEETINGS */}
          {tab === 'meetings' ? meetingsPanel : null}

          {/* FILES & REQUESTS */}
          {tab === 'files' && isAdmin ? (
            <div className="space-y-6">
              {driveEnabled ? (
                <DriveFilesPanel
                  target="project"
                  id={p.id}
                  ownLabel="This project"
                  related={driveRelated}
                  description="Briefs, designs, assets and anything else for this project, saved in the Trailhead Shared Drive."
                />
              ) : null}
              <section>
                <h3 className="mb-2 text-sm font-semibold text-[color:var(--text)]">Information requests</h3>
                <LinkedRfis scope="project" id={p.id} />
              </section>
              <section>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[color:var(--text)]">Roadmap imports</h3>
                    <p className="text-xs text-[color:var(--text-3)]">Upload a .docx or .md roadmap and review the tasks it finds before they’re added.</p>
                  </div>
                  <Link className="btn btn-ghost btn-sm" href={`/projects/records/${p.id}/import-roadmap`}>
                    Import roadmap
                  </Link>
                </div>
                {imports.length === 0 ? (
                  <div className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-8 text-center text-sm text-[color:var(--text-3)]">No imports yet.</div>
                ) : (
                  <ul className="divide-y divide-[color:var(--border)] overflow-hidden rounded-card border border-[color:var(--border)]">
                    {imports.map((imp) => (
                      <li key={imp.id}>
                        <Link href={`/projects/records/${p.id}/import-roadmap?import_id=${imp.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--surface-2)]">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-[color:var(--text)]">{imp.source_filename}</span>
                            <span className="block text-xs text-[color:var(--text-3)]">
                              {shortDate(imp.created_at)}
                              {imp.task_count_committed != null ? ` · ${imp.task_count_committed} tasks added` : ''}
                            </span>
                          </span>
                          <span className="status-badge status-grey">{imp.status}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ) : null}

          {/* DETAILS */}
          {tab === 'details' && isAdmin ? (
            <div className="mx-auto max-w-[880px] space-y-5">
              {detailsPanel}
              <section className="os-card overflow-hidden">
                <header className="px-5 pt-5 sm:px-6">
                  <h2 className="text-base font-semibold text-[color:var(--text)]">End or remove</h2>
                  <p className="mt-1 text-sm text-[color:var(--text-2)]">Ending marks it completed or cancelled and keeps everything. Delete is for mistakes; tasks and time are kept but detached.</p>
                </header>
                <div className="flex flex-wrap gap-2 px-5 pb-5 pt-4 sm:px-6">
                  {!ended ? (
                    <button className="btn btn-ghost btn-sm" onClick={() => setEndOpen(true)}>
                      End project
                    </button>
                  ) : null}
                  <button className="btn btn-danger btn-sm" onClick={() => setDeleteOpen(true)}>
                    Delete project
                  </button>
                </div>
              </section>
            </div>
          ) : null}
        </div>
      </div>

      {endOpen ? <EndProjectDialog projectId={p.id} openTaskCount={openTasks} onClose={() => setEndOpen(false)} /> : null}

      <ConfirmDialog
        open={!!removeMs}
        onOpenChange={(o) => {
          if (!o) setRemoveMs(null)
        }}
        title={removeMs && milestoneDependentCounts[removeMs.id] ? 'Cannot delete milestone' : 'Delete milestone?'}
        description={
          removeMs && milestoneDependentCounts[removeMs.id]
            ? `This milestone has ${milestoneDependentCounts[removeMs.id]} linked task(s). Reassign or delete them first.`
            : `${removeMs?.title ?? 'This milestone'} will be deleted.`
        }
        confirmLabel="Delete"
        hideConfirm={!!(removeMs && milestoneDependentCounts[removeMs.id])}
        variant="destructive"
        loading={pending}
        onConfirm={() => removeMs && run(() => deleteMilestone(removeMs.id), () => setRemoveMs(null))}
      />

      <ConfirmDialog
        open={!!removePhase}
        onOpenChange={(o) => {
          if (!o) setRemovePhase(null)
        }}
        title="Delete phase?"
        description={`${removePhase?.name ?? 'This phase'} comes off the plan. Tasks in it stay on the project.`}
        confirmLabel="Delete"
        variant="destructive"
        loading={pending}
        onConfirm={() => removePhase && run(() => deletePhase(p.id, removePhase.id), () => setRemovePhase(null))}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete project?"
        description={`${p.name} will be permanently removed, with its phases and milestones. Tasks and time entries are kept but detached.`}
        confirmLabel="Delete project"
        variant="destructive"
        confirmPhrase={p.name}
        confirmPhraseLabel="Type the project name to confirm"
        onConfirm={() => void doDelete()}
      />
    </div>
  )
}
