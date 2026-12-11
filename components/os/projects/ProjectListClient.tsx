'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import PageHeader from '@/components/ui/PageHeader'
import { TONE_TEXT } from '@/components/os/engagements/EngagementsClient'
import { fmtHours, shortDate, type Tone } from '@/lib/engagements/view'
import { PROJECT_STATUS_LABEL, PROJECT_STATUS_TONE, PROJECT_TABS, type ProjectTab } from '@/lib/projects/view'

export type ProjectListRow = {
  id: string
  name: string
  summary: string | null
  status: string
  tab: Exclude<ProjectTab, 'all'>
  client: string | null
  engagement: { id: string; name: string; code: string | null } | null
  owner: string | null
  tasks: number
  done: number
  milestones: { total: number; achieved: number }
  next: { title: string; date: string; note: string; tone: Tone } | null
  lateMilestones: number
  timeline: { pct: number | null; label: string; note: string | null; tone: Tone }
  hours: number
}

function Kpi({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="os-card px-5 py-4">
      <p className="text-xs font-medium text-[color:var(--text-3)]">{label}</p>
      <div className="mt-1.5">{children}</div>
      {sub ? <p className="mt-1 text-xs text-[color:var(--text-3)]">{sub}</p> : null}
    </div>
  )
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="w-full max-w-[9.5rem]">
      <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
        <span className="font-semibold text-[color:var(--text)]">
          {done}/{total} <span className="font-normal text-[color:var(--text-3)]">tasks</span>
        </span>
        <span className="text-[color:var(--text-3)]">{pct}%</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-pill bg-[var(--surface-3)]">
        <div className="h-full rounded-pill bg-[var(--accent)]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

const big = 'text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]'

export default function ProjectListClient({ rows, initialTab, initialQuery }: { rows: ProjectListRow[]; initialTab: string; initialQuery: string }) {
  const [tab, setTab] = useState<ProjectTab>(PROJECT_TABS.some((t) => t.value === initialTab) ? (initialTab as ProjectTab) : 'active')
  const [query, setQuery] = useState(initialQuery)

  useEffect(() => {
    const p = new URLSearchParams()
    if (tab !== 'active') p.set('tab', tab)
    if (query.trim()) p.set('q', query.trim())
    const qs = p.toString()
    window.history.replaceState(null, '', qs ? `/projects?${qs}` : '/projects')
  }, [tab, query])

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => [r.name, r.summary ?? '', r.client ?? '', r.engagement?.name ?? '', r.engagement?.code ?? '', r.owner ?? ''].some((v) => v.toLowerCase().includes(q)))
  }, [rows, query])

  const counts = useMemo(() => {
    const c: Record<ProjectTab, number> = { active: 0, planning: 0, on_hold: 0, done: 0, all: scoped.length }
    for (const r of scoped) c[r.tab] += 1
    return c
  }, [scoped])

  const visible = useMemo(() => {
    const list = tab === 'all' ? scoped : scoped.filter((r) => r.tab === tab)
    // Late work first, then whatever's due soonest.
    return [...list].sort((a, b) => {
      const al = a.lateMilestones || a.timeline.tone === 'late' ? 0 : 1
      const bl = b.lateMilestones || b.timeline.tone === 'late' ? 0 : 1
      if (al !== bl) return al - bl
      return (a.next?.date ?? '9999').localeCompare(b.next?.date ?? '9999') || a.name.localeCompare(b.name)
    })
  }, [scoped, tab])

  const kpis = useMemo(() => {
    const live = rows.filter((r) => r.tab === 'active' || r.tab === 'planning' || r.tab === 'on_hold')
    const openTasks = live.reduce((s, r) => s + (r.tasks - r.done), 0)
    const dueSoon = live.filter((r) => r.next && r.next.tone === 'soon').length
    const late = live.filter((r) => r.lateMilestones > 0 || r.timeline.tone === 'late')
    const hours = live.reduce((s, r) => s + r.hours, 0)
    return {
      active: rows.filter((r) => r.tab === 'active').length,
      planning: rows.filter((r) => r.tab === 'planning').length,
      onHold: rows.filter((r) => r.tab === 'on_hold').length,
      openTasks,
      liveCount: live.length,
      dueSoon,
      late: late.length,
      hours,
    }
  }, [rows])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Delivery"
        title="Projects"
        actions={
          <Link href="/projects/new" className="btn btn-primary">
            New project
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active projects" sub={`${kpis.planning} planning · ${kpis.onHold} on hold`}>
          <span className={big}>{kpis.active}</span>
        </Kpi>
        <Kpi label="Open tasks" sub={`Across ${kpis.liveCount} live project${kpis.liveCount === 1 ? '' : 's'}`}>
          <span className={big}>{kpis.openTasks}</span>
        </Kpi>
        <Kpi label="Milestones in the next 14 days" sub={kpis.late ? <span className="text-[color:var(--red-strong)]">{kpis.late} project{kpis.late === 1 ? '' : 's'} running late</span> : 'Nothing late'}>
          <span className={big}>{kpis.dueSoon}</span>
        </Kpi>
        <Kpi label="Hours logged" sub="On live projects, all time">
          <span className={big}>{fmtHours(kpis.hours)}h</span>
        </Kpi>
      </div>

      <div className="os-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] px-4 pt-2">
          <nav className="-mb-px flex flex-1 gap-1 overflow-x-auto" aria-label="Project status">
            {PROJECT_TABS.map((t) => {
              const active = tab === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[color:var(--text)] text-[color:var(--text)]' : 'border-transparent text-[color:var(--text-3)] hover:text-[color:var(--text)]'
                  }`}
                >
                  {t.label}
                  <span className="rounded-pill bg-[var(--surface-2)] px-2 py-0.5 text-[11px] tabular-nums text-[color:var(--text-2)]">{counts[t.value]}</span>
                </button>
              )
            })}
          </nav>
          <div className="w-full pb-2 sm:w-auto">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search project, client or engagement"
              className="os-input w-full px-3 py-2 text-sm sm:w-72"
              aria-label="Search projects"
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-[color:var(--text)]">{query ? 'No projects match.' : 'No projects here.'}</p>
            {!query && rows.length === 0 ? (
              <Link href="/projects/new" className="btn btn-primary mt-4 inline-flex">
                Create your first project
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-[color:var(--border)] bg-[var(--surface-2)] text-left">
                  <th className="os-label py-3 pl-4 pr-3">Project</th>
                  <th className="os-label hidden px-3 py-3 md:table-cell">Progress</th>
                  <th className="os-label px-3 py-3">Next milestone</th>
                  <th className="os-label hidden px-3 py-3 lg:table-cell">Timeline</th>
                  <th className="os-label py-3 pl-3 pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const href = `/projects/records/${r.id}`
                  return (
                    <tr key={r.id} className="group border-b border-[color:var(--border)] last:border-b-0 hover:bg-[var(--surface-2)]">
                      <td className="py-3.5 pl-4 pr-3">
                        <Link href={href} className="block min-w-[14rem]">
                          <span className="font-semibold text-[color:var(--text)] group-hover:underline">{r.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[color:var(--text-3)]">
                            {r.engagement?.code ? <span className="os-mono">{r.engagement.code}</span> : null}
                            {r.engagement?.code ? <span aria-hidden>·</span> : null}
                            <span>{r.client ?? (r.engagement ? 'Internal' : 'No client')}</span>
                            {!r.engagement ? <span className="rounded-pill bg-[var(--surface-3)] px-1.5 text-[11px]">Standalone</span> : null}
                            {r.owner ? (
                              <>
                                <span aria-hidden>·</span>
                                <span>{r.owner}</span>
                              </>
                            ) : null}
                          </span>
                        </Link>
                      </td>
                      <td className="hidden px-3 py-3.5 md:table-cell">
                        <ProgressBar done={r.done} total={r.tasks} />
                      </td>
                      <td className="px-3 py-3.5">
                        {r.next ? (
                          <>
                            <span className="block max-w-[15rem] truncate text-[color:var(--text)]">{r.next.title}</span>
                            <span className={`block text-xs ${TONE_TEXT[r.next.tone]}`}>
                              {r.next.tone === 'muted' ? r.next.note : `${shortDate(r.next.date, { year: false })} · ${r.next.note}`}
                            </span>
                          </>
                        ) : (
                          <span className="text-xs text-[color:var(--text-3)]">{r.milestones.total ? `All ${r.milestones.total} done` : 'None set'}</span>
                        )}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3.5 lg:table-cell">
                        <span className="text-[color:var(--text)]">{r.timeline.label}</span>
                        {r.timeline.note ? <span className={`block text-xs ${TONE_TEXT[r.timeline.tone]}`}>{r.timeline.note}</span> : null}
                      </td>
                      <td className="py-3.5 pl-3 pr-4">
                        <span className={`status-badge status-${PROJECT_STATUS_TONE[r.status] ?? 'grey'}`}>{PROJECT_STATUS_LABEL[r.status] ?? r.status}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
