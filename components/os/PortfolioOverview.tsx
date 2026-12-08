import Link from 'next/link'
import { formatCurrency } from '@/lib/format'
import type { EngagementHealth, PortfolioOverview as PortfolioData, ProjectHealth } from '@/lib/db/portfolio'

// min-w-0: a grid item's default minimum is its content width, so one long
// truncated name used to widen every card in the column (and the page with it).
const card = 'block min-w-0 rounded-card border border-[color:var(--border)] bg-[var(--surface)] px-4 py-3 transition hover:border-[color:var(--accent)]'
// `.tag-chip` is the design system's own status vocabulary, with AA-passing
// -strong/-dim token pairs. The raw `bg-[var(--emerald-dim)] text-[var(--text-2)]` palette
// classes this used to carry were a second, unaudited status language.
const pill = 'tag-chip'

function fmtDate(iso: string): string {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso)
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(d)
}

const ENG_STATUS: Record<string, string> = {
  Active: 'emerald', Paused: 'amber', Draft: 'grey',
}
const PROJ_STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'emerald' },
  planning: { label: 'Planning', cls: 'accent' },
  on_hold: { label: 'On hold', cls: 'amber' },
}

/** A used/allowance bar. Colour escalates as the month's hours approach and pass the cap. */
function HoursBar({ used, cap }: { used: number; cap: number | null }) {
  if (cap == null || cap === 0) {
    return (
      <div className="mt-2 flex items-baseline justify-between text-xs text-[color:var(--text-2)]">
        <span className="font-semibold text-[color:var(--text)]">{used.toFixed(1)}h</span>
        <span className="text-[color:var(--text-3)]">no monthly cap</span>
      </div>
    )
  }
  const pct = Math.min(100, Math.round((used / cap) * 100))
  const over = used > cap
  const bar = over ? 'bg-[var(--red)]' : pct >= 80 ? 'bg-[var(--amber)]' : 'bg-[var(--accent)]'
  return (
    <div className="mt-2">
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-semibold text-[color:var(--text)]">{used.toFixed(1)}h <span className="font-normal text-[color:var(--text-3)]">/ {cap}h</span></span>
        <span className={over ? 'font-semibold text-[var(--red-strong)]' : 'text-[color:var(--text-3)]'}>
          {over ? `+${(used - cap).toFixed(1)}h over` : `${pct}%`}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-pill bg-[var(--surface-3)]">
        <div className={`h-full rounded-pill ${bar}`} style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
    </div>
  )
}

function EngagementCard({ e }: { e: EngagementHealth }) {
  return (
    <Link href={`/engagements/${e.id}`} className={card}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[color:var(--text)]">{e.client ?? e.name}</p>
          <p className="truncate text-xs text-[color:var(--text-3)]">{e.client ? e.name : e.code ?? ' '}</p>
        </div>
        <span className={`${pill} ${ENG_STATUS[e.status] ?? 'grey'}`}>{e.status}</span>
      </div>
      <HoursBar used={e.hoursUsed} cap={e.includedHours} />
      {e.retainer ? (
        <p className="mt-2 text-[11px] text-[color:var(--text-3)]">{formatCurrency(e.retainer, e.currency)}/mo retainer</p>
      ) : null}
    </Link>
  )
}

function ProjectCard({ p }: { p: ProjectHealth }) {
  const pct = p.taskTotal ? Math.round((p.taskDone / p.taskTotal) * 100) : 0
  const status = PROJ_STATUS[p.status] ?? { label: p.status, cls: 'grey' }
  return (
    <Link href={`/projects/records/${p.id}`} className={card}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[color:var(--text)]">{p.name}</p>
          <p className="truncate text-xs text-[color:var(--text-3)]">{[p.account, p.workstream].filter(Boolean).join(' · ') || ' '}</p>
        </div>
        <span className={`${pill} ${status.cls}`}>{status.label}</span>
      </div>
      <div className="mt-3">
        <div className="flex items-baseline justify-between text-xs">
          <span className="font-semibold text-[color:var(--text)]">{p.taskDone}<span className="font-normal text-[color:var(--text-3)]">/{p.taskTotal} tasks</span></span>
          <span className="text-[color:var(--text-3)]">{pct}%</span>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-pill bg-[var(--surface-3)]">
          <div className="h-full rounded-pill bg-[var(--accent)]" style={{ width: `${Math.max(2, pct)}%` }} />
        </div>
      </div>
      {p.nextMilestone ? (
        <p className="mt-2 truncate text-[11px] text-[color:var(--text-3)]">Next: {p.nextMilestone.name} · {fmtDate(p.nextMilestone.date)}</p>
      ) : null}
    </Link>
  )
}

function Stat({ value, label, tone }: { value: number | string; label: string; tone?: 'warn' }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className={`text-xl font-semibold sm:text-2xl tracking-[-0.02em] ${tone === 'warn' ? 'text-[var(--red-strong)]' : 'text-[color:var(--text)]'}`}>{value}</span>
      {/* Sentence case, not the tracked uppercase label: three of these share a
          row in a ~340px column, where "ENGAGEMENTS" ran into its neighbour. */}
      <span className="text-xs font-medium leading-tight text-[color:var(--text-3)]">{label}</span>
    </div>
  )
}

export default function PortfolioOverview({ data }: { data: PortfolioData }) {
  const { engagements, projects, counts } = data
  if (engagements.length === 0 && projects.length === 0) return null

  return (
    <section className="@container space-y-4 sm:space-y-5">
      {/* One row of three at every width; it used to wrap into a tall stack on a phone. */}
      <div className={`grid gap-x-4 gap-y-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 sm:px-5 sm:py-4 ${counts.overCap > 0 ? 'grid-cols-2 @md:grid-cols-4' : 'grid-cols-3'}`}>
        <Stat value={counts.engagementsActive} label="Engagements" />
        <Stat value={counts.projectsActive} label="Projects" />
        <Stat value={`${counts.hoursThisMonth}h`} label="Hours this month" />
        {counts.overCap > 0 ? <Stat value={counts.overCap} label="Over allowance" tone="warn" /> : null}
      </div>

      {engagements.length ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Engagements</h2>
            <Link href="/engagements" className="text-xs text-[color:var(--text-3)] hover:text-[color:var(--accent-strong)]">All →</Link>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:gap-3 @xl:grid-cols-2 @5xl:grid-cols-3">
            {engagements.map((e) => <EngagementCard key={e.id} e={e} />)}
          </div>
        </div>
      ) : null}

      {projects.length ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Projects</h2>
            <Link href="/projects" className="text-xs text-[color:var(--text-3)] hover:text-[color:var(--accent-strong)]">All →</Link>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:gap-3 @xl:grid-cols-2 @5xl:grid-cols-3">
            {projects.map((p) => <ProjectCard key={p.id} p={p} />)}
          </div>
        </div>
      ) : null}
    </section>
  )
}
