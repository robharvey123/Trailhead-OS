import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import AgentsTabs from '@/components/agents/AgentsTabs'
import DayTrail from '@/components/agents/DayTrail'
import PageHeader from '@/components/ui/PageHeader'
import { CHIEF_OF_STAFF_SLUG, type AgentBrief } from '@/lib/agents/brief'
import { loadCommandCentre, type TeamMember } from '@/lib/agents/command-centre'
import { PERMISSION_LABEL, RISK, RUN_STATUS, londonDateTime, relativeTime } from '@/lib/agents/format'
import { agentsPageContext } from '@/lib/agents/page'

export const metadata = { title: 'Command centre' }
export const dynamic = 'force-dynamic'

const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function Panel({ title, action, children }: { title: string; action?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section className="os-card p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="os-section-title">{title}</h2>
        {action ? <Link href={action.href} className="text-sm font-medium text-[var(--accent-strong)]">{action.label}</Link> : null}
      </div>
      {children}
    </section>
  )
}

const Big = ({ children }: { children: ReactNode }) => <p className="text-5xl font-semibold tracking-tight text-[var(--text)]">{children}</p>
const NotLoaded = () => <p className="text-sm text-[var(--red-strong)]">This did not load. Reload the page to try again.</p>

function Bar({ label, value, share, note, tone = 'bg-[var(--accent)]' }: { label: string; value: string; share: number; note?: string; tone?: string }) {
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm font-medium text-[var(--text)]">
        <span className="min-w-0 truncate">{label}</span>
        <span>{value}</span>
      </div>
      <div className="mt-1 h-3 overflow-hidden rounded-pill bg-[var(--surface-3)]">
        <div className={`h-full rounded-pill ${tone}`} style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} />
      </div>
      {note ? <p className="mt-1 text-xs text-[var(--text-3)]">{note}</p> : null}
    </div>
  )
}

function BriefList({ title, items, empty }: { title: string; items: AgentBrief['watch']; empty: string }) {
  return (
    <Panel title={title}>
      {items.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">{empty}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((item, i) => (
            <li key={i} className="py-3 first:pt-0 last:pb-0">
              <p className="break-words font-medium text-[var(--text)]">{item.title}</p>
              <p className="break-words text-sm text-[var(--text-2)]">
                {item.detail} {item.link ? <a href={item.link} className="font-medium text-[var(--accent-strong)]">Open</a> : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Member({ member: { agent, lastRun } }: { member: TeamMember }) {
  const status = agent.status === 'paused' ? { label: 'Paused', tone: 'status-amber' } : lastRun ? RUN_STATUS[lastRun.status] : { label: 'Not run yet', tone: 'status-grey' }
  return (
    <Link href={`/agents/${agent.slug}`} className="os-card block p-4 no-underline hover:border-[var(--accent)]">
      <span className="block font-semibold text-[var(--text)]">{agent.name}</span>
      <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-3)]">
        <span className={`status-badge ${status.tone}`}>{status.label}</span>
        {lastRun ? relativeTime(lastRun.started_at) : null}
        {agent.pending_approvals ? <span className="status-badge no-dot status-amber">{agent.pending_approvals} waiting</span> : null}
      </span>
      {lastRun?.summary ? <span className="mt-2 line-clamp-3 block break-words text-sm text-[var(--text-2)]">{lastRun.summary}</span> : null}
    </Link>
  )
}

/** The whole business at a glance: the Chief of Staff's brief, live figures and what every agent last did. Admins only. */
export default async function CommandCentrePage() {
  const { db, isAdmin } = await agentsPageContext()
  if (!isAdmin) redirect('/agents')
  const { brief, events, invoices, tasks, calls, approvals, team } = await loadCommandCentre(db)

  const priorities = brief?.content.priorities ?? []
  const chief = team?.find((m) => m.agent.slug === CHIEF_OF_STAFF_SLUG)
  const members = team?.filter((m) => m !== chief) ?? []
  const owed = invoices?.reduce((sum, invoice) => sum + invoice.gbp, 0) ?? 0
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Agents" title="Command centre" tabs={<AgentsTabs active="/agents/command" pending={approvals?.length} />} />

      <section className="th-dark overflow-hidden rounded-card bg-[var(--bg)]">
        <div className="px-5 pt-5 md:px-8 md:pt-7">
          <p className="text-sm text-[var(--text-2)]">{today}</p>
          <h2 className="mt-1 max-w-3xl break-words font-[family-name:var(--serif)] text-3xl font-bold leading-tight text-[var(--text)] md:text-4xl">
            {brief?.content.headline ?? 'No brief yet'}
          </h2>
          <p className="mb-4 mt-2 text-sm text-[var(--text-2)]">
            {brief ? <>Written {londonDateTime(brief.writtenAt)}. <Link href={`/agents/runs/${brief.runId}`} className="text-[var(--accent-strong)]">See the run</Link></> : 'It appears here after the Chief of Staff next runs.'}
          </p>
        </div>
        <DayTrail priorities={priorities} events={events ?? []} />
      </section>

      {priorities.length ? (
        <section aria-label="Priorities" className="grid gap-4 md:grid-cols-3">
          {priorities.map((priority, i) => (
            <div key={i} className="os-card flex flex-col p-5">
              <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-pill bg-[var(--accent)] text-base font-bold text-[var(--on-accent)]">{i + 1}</span>
              <h3 className="break-words text-lg font-semibold leading-snug text-[var(--text)]">{priority.title}</h3>
              <p className="mt-1 break-words text-sm text-[var(--text-2)]">{priority.why}</p>
              {priority.link ? <a href={priority.link} className="mt-auto pt-3 text-sm font-semibold text-[var(--accent-strong)]">{priority.action ?? 'Open'}</a> : null}
            </div>
          ))}
        </section>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Waiting for your yes" action={{ href: '/agents/approvals', label: 'Open approvals' }}>
          {!approvals ? <NotLoaded /> : (
            <>
              <Big>{approvals.length}</Big>
              <ul className="mt-4 divide-y divide-[var(--border)]">
                {approvals.slice(0, 6).map((action) => (
                  <li key={action.id} className="flex items-start justify-between gap-3 py-2.5 text-sm text-[var(--text)]">
                    <span className="min-w-0 break-words">{action.title}</span>
                    <span className={`status-badge shrink-0 ${RISK[action.risk].tone}`}>{RISK[action.risk].label}</span>
                  </li>
                ))}
              </ul>
              {approvals.length > 6 ? <p className="text-sm text-[var(--text-3)]">And {approvals.length - 6} more.</p> : null}
            </>
          )}
        </Panel>

        <Panel title="Money owed and late" action={{ href: '/invoicing', label: 'Open invoices' }}>
          {!invoices ? <NotLoaded /> : (
            <>
              <Big>{pounds.format(owed)}</Big>
              <p className="mb-4 text-sm text-[var(--text-3)]">{plural(invoices.length, 'overdue invoice')}, in pounds. Test invoices under £5 are left out.</p>
              <div className="space-y-3">
                {invoices.slice(0, 5).map((invoice) => (
                  <Bar
                    key={invoice.id}
                    label={`${invoice.name}, ${invoice.number}`}
                    value={pounds.format(invoice.gbp)}
                    share={invoice.gbp / invoices[0].gbp}
                    note={`${plural(invoice.daysLate, 'day')} late`}
                    tone="bg-[var(--red)]"
                  />
                ))}
              </div>
            </>
          )}
        </Panel>

        <Panel title="Overdue work" action={{ href: '/tasks', label: 'Open tasks' }}>
          {!tasks ? <NotLoaded /> : (
            <>
              <Big>{tasks.count}</Big>
              <p className="mb-4 text-sm text-[var(--text-3)]">Each dot is a task. Red is high or urgent.</p>
              <div className="space-y-3">
                {tasks.groups.slice(0, 7).map((group) => (
                  <div key={group.name}>
                    <div className="flex justify-between gap-3 text-sm font-medium text-[var(--text)]">
                      <span className="min-w-0 truncate">{group.name}</span>
                      <span>{group.tasks.length}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {group.tasks.map((task) => (
                        <span key={task.id} title={task.title} className={`h-4 w-4 rounded-pill ${task.high ? 'bg-[var(--red)]' : 'bg-[var(--border-light)]'}`} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Panel>

        <Panel title="Call list" action={{ href: '/outreach/calls', label: 'Open call queue' }}>
          {!calls ? <NotLoaded /> : (
            <>
              <Big>{calls.clear}</Big>
              <p className="mb-4 text-sm text-[var(--text-3)]">
                cleared to call, with {plural(calls.onList, 'new lead')} on the list.{calls.credits === 0 ? ' Phone screening has run out of credits.' : ''}
              </p>
              <div className="space-y-3">
                <Bar label="New leads" value={String(calls.onList)} share={calls.onList ? 1 : 0} />
                <Bar label="Cleared to call" value={String(calls.clear)} share={calls.onList ? calls.clear / calls.onList : 0} />
                <Bar label="Calls made this week" value={String(calls.dials)} share={calls.onList ? calls.dials / calls.onList : 0} />
                <Bar label="Demos booked this week" value={String(calls.demos)} share={calls.onList ? calls.demos / calls.onList : 0} />
              </div>
            </>
          )}
        </Panel>
      </div>

      <section className="os-card-muted p-5">
        <h2 className="os-section-title mb-4">Your AI team</h2>
        {!team ? <NotLoaded /> : (
          <>
            {chief ? (
              <>
                <Link href={`/agents/${chief.agent.slug}`} className="th-dark mx-auto block max-w-md rounded-card bg-[var(--bg)] p-5 text-center no-underline">
                  <span className="block text-lg font-semibold text-[var(--text)]">{chief.agent.name}</span>
                  <span className="mt-1 block text-sm text-[var(--text-2)]">
                    {chief.agent.schedule ?? 'No schedule'}. Last ran {relativeTime(chief.agent.last_run_at).toLowerCase()}.
                  </span>
                  <span className="mt-1 block text-sm text-[var(--text-2)]">{PERMISSION_LABEL[chief.agent.permission_level]}</span>
                </Link>
                <div aria-hidden="true" className="mx-auto h-6 w-0.5 bg-[var(--accent)]" />
              </>
            ) : null}
            <div className="grid gap-3 border-t-2 border-[var(--accent)] pt-4 sm:grid-cols-2 xl:grid-cols-3">
              {members.map((member) => <Member key={member.agent.id} member={member} />)}
            </div>
          </>
        )}
      </section>

      {brief ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <BriefList title="Keep an eye on" items={brief.content.watch} empty="Nothing to watch." />
          <BriefList title="Handled for you" items={brief.content.handled} empty="Nothing handled in this run." />
        </div>
      ) : null}
    </div>
  )
}
