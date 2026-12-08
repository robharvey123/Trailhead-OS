import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/ui/PageHeader'
import { listSalesProducts } from '@/lib/sales/data'
import {
  getSalesDashboard,
  STAGE_LABELS,
  type WeekStats,
} from '@/lib/sales/queue'
import { getCurrentProfile } from '@/lib/auth/roles'
import { canUse, getAccessFor } from '@/lib/auth/access'
import { getTokenForUser } from '@/lib/google/mailbox'
import {
  listMyTasks,
  listSeatCampaigns,
  type SeatTask,
} from '@/lib/sales/team-data'

export const metadata = { title: 'Today' }
export const dynamic = 'force-dynamic'

type SupabaseServer = Awaited<ReturnType<typeof createClient>>

const METRICS: Array<{ key: keyof WeekStats; label: string }> = [
  { key: 'dials', label: 'Dials' },
  { key: 'conversations', label: 'Conversations' },
  { key: 'demosBooked', label: 'Demos booked' },
  { key: 'demosRun', label: 'Demos run' },
  { key: 'trials', label: 'Trials started' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
]

function Tile({
  label,
  value,
  hint,
}: {
  label: string
  value: number
  hint?: string
}) {
  return (
    <div className="card">
      <p className="os-label">{label}</p>
      <p className="stat-value mt-1">{value}</p>
      {hint ? (
        <p className="mt-1 text-xs text-[color:var(--text-3)]">{hint}</p>
      ) : null}
    </div>
  )
}

function greeting(now: Date): string {
  const h = Number(
    now.toLocaleString('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Europe/London',
    })
  )
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function dueLabel(
  due: string | null,
  today: string
): { text: string; overdue: boolean } | null {
  if (!due) return null
  if (due < today) return { text: 'Overdue', overdue: true }
  if (due === today) return { text: 'Today', overdue: false }
  return {
    text: new Date(`${due}T12:00:00`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
    }),
    overdue: false,
  }
}

function TasksCard({ tasks, today }: { tasks: SeatTask[]; today: string }) {
  const dueNow = tasks.filter((t) => t.due_date && t.due_date <= today).length
  return (
    <section className="panel p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">My tasks</h2>
        <Link
          href="/sales/tasks"
          className="text-sm text-[color:var(--accent-strong)] hover:underline"
        >
          All tasks
        </Link>
      </div>
      <p className="mt-1 text-xs text-[color:var(--text-3)]">
        {tasks.length === 0
          ? 'Nothing open.'
          : `${tasks.length} open${dueNow ? `, ${dueNow} due today or overdue` : ''}.`}
      </p>
      {tasks.length ? (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {tasks.slice(0, 6).map((t) => {
            const due = dueLabel(t.due_date, today)
            return (
              <li
                key={t.id}
                className="flex items-center justify-between gap-3 py-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{t.title}</span>
                  {t.project_name ? (
                    <span className="block truncate text-xs text-[color:var(--text-3)]">
                      {t.project_name}
                    </span>
                  ) : null}
                </span>
                {due ? (
                  <span
                    className={`shrink-0 whitespace-nowrap text-xs ${due.overdue ? 'font-semibold text-[color:var(--danger,#b42318)]' : 'text-[color:var(--text-2)]'}`}
                  >
                    {due.text}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

function OutreachCard({
  campaigns,
}: {
  campaigns: Awaited<ReturnType<typeof listSeatCampaigns>>
}) {
  const live = campaigns.filter((c) => c.status === 'running')
  const sum = (k: 'sent' | 'opened' | 'replied') =>
    campaigns.reduce((a, c) => a + c[k], 0)
  return (
    <section className="panel p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Outreach</h2>
        <Link
          href="/sales/outreach"
          className="text-sm text-[color:var(--accent-strong)] hover:underline"
        >
          Campaigns
        </Link>
      </div>
      <p className="mt-1 text-xs text-[color:var(--text-3)]">
        {campaigns.length} campaigns, {live.length} running.
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {(
          [
            ['Sent', sum('sent')],
            ['Opened', sum('opened')],
            ['Replied', sum('replied')],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="card">
            <dt className="os-label">{label}</dt>
            <dd className="stat-value mt-1">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export default async function TodayPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  const access = profile
    ? await getAccessFor(supabase, profile.id, profile.role)
    : null
  const can = (k: Parameters<typeof canUse>[1]) =>
    access ? canUse(access.modules, k) : false
  const showSales = can('call_queue') || can('pipeline')
  const showTasks = can('tasks')
  const showOutreach = can('outreach')
  const now = new Date()
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
  const firstName = (profile?.display_name ?? '').trim().split(/\s+/)[0]

  const [tasks, campaigns] = await Promise.all([
    showTasks
      ? listMyTasks(supabase, profile?.person_id ?? null)
          .then((r) => r.open)
          .catch(() => [])
      : Promise.resolve([] as SeatTask[]),
    showOutreach
      ? listSeatCampaigns(supabase).catch(() => [])
      : Promise.resolve([]),
  ])
  // A seat without Google has no Inbox or Calendar yet: say so first thing.
  const googleToken =
    access?.isSeat && profile ? await getTokenForUser(profile.id) : null
  const needsGoogle = Boolean(access?.isSeat) && !googleToken
  const nothing = !showSales && !showTasks && !showOutreach

  return (
    <div className="space-y-6">
      <PageHeader
        title={firstName ? `${greeting(now)}, ${firstName}` : greeting(now)}
        description={now.toLocaleDateString('en-GB', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'Europe/London',
        })}
        actions={
          can('call_queue') ? (
            <Link href="/sales/queue" className="btn btn-primary btn-sm">
              Open today&apos;s queue
            </Link>
          ) : undefined
        }
      />
      {needsGoogle ? (
        <section className="panel flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">
              Connect your Google account
            </h2>
            <p className="mt-1 text-sm text-[color:var(--text-2)]">
              Your Trailhead Gmail and Calendar show up here once you connect.
              Your mail stays private to you.
            </p>
          </div>
          <a className="btn btn-primary btn-sm" href="/api/auth/google">
            Connect Google
          </a>
        </section>
      ) : null}
      {showTasks || showOutreach ? (
        <div
          className={`grid grid-cols-1 gap-4 [&>*]:min-w-0 ${showTasks && showOutreach ? 'lg:grid-cols-2' : ''}`}
        >
          {showTasks ? <TasksCard tasks={tasks} today={today} /> : null}
          {showOutreach ? <OutreachCard campaigns={campaigns} /> : null}
        </div>
      ) : null}
      {showSales ? (
        <SalesSections
          supabase={supabase}
          calls={can('call_queue')}
          funnel={can('pipeline')}
        />
      ) : null}
      {nothing ? (
        <section className="panel p-6 text-sm text-[color:var(--text-2)]">
          Nothing is switched on for you yet. Rob can turn areas on in Settings.
        </section>
      ) : null}
    </div>
  )
}

/** Calling stats for a seat with the call queue; the stage funnel for anyone with the pipeline. */
async function SalesSections({
  supabase,
  calls,
  funnel,
}: {
  supabase: SupabaseServer
  calls: boolean
  funnel: boolean
}) {
  const [d, products] = await Promise.all([
    getSalesDashboard(supabase),
    listSalesProducts(supabase),
  ])
  const maxFunnel = Math.max(1, ...d.funnel.map((f) => f.count))
  const weekLabel = new Date(d.weekStartsAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  })

  return (
    <div className="space-y-6">
      {calls ? (
        <>
          <section
            aria-labelledby="week-title"
            className="panel overflow-x-auto p-4"
          >
            <h2 id="week-title" className="text-sm font-semibold">
              Calls this week
            </h2>
            <p className="text-xs text-[color:var(--text-3)]">
              Week starting Monday {weekLabel}, against the week before.
            </p>
            <table className="data-table mt-2">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="text-right!">This week</th>
                  <th className="text-right!">Last week</th>
                </tr>
              </thead>
              <tbody>
                {METRICS.map((m) => (
                  <tr key={m.key}>
                    <td>{m.label}</td>
                    <td className="text-right font-semibold tabular-nums">
                      {d.thisWeek[m.key]}
                    </td>
                    <td className="text-right tabular-nums text-[color:var(--text-2)]">
                      {d.lastWeek[m.key]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-[color:var(--text-3)]">
              Conversations count CONV, DEMO, TRIAL and WON outcomes. Demos run
              are DEMO outcomes logged on the Demo channel.
            </p>
          </section>

          <section
            aria-label="List health"
            className="grid grid-cols-2 gap-3 md:grid-cols-4"
          >
            <Tile
              label="New, not yet called"
              value={d.listHealth.newRemaining}
            />
            <Tile
              label="CTPS-clear now"
              value={d.listHealth.ctpsClear}
              hint="Screened clear in the last 28 days"
            />
            <Tile
              label="Screened over 21 days ago"
              value={d.listHealth.screenedOver21Days}
              hint="Re-screen within a week to keep calling"
            />
            <Tile
              label="Needs a CTPS screen"
              value={d.listHealth.needsScreening}
              hint="Hidden from the queue until screened"
            />
          </section>
        </>
      ) : null}

      {funnel ? (
        <section aria-labelledby="funnel-title" className="panel p-4">
          <div className="flex items-center justify-between">
            <h2 id="funnel-title" className="text-sm font-semibold">
              Stage funnel
            </h2>
            <Link
              href="/sales/pipeline"
              className="text-sm text-[color:var(--accent-strong)] hover:underline"
            >
              Pipeline
            </Link>
          </div>
          <ul className="mt-3 space-y-1.5">
            {d.funnel.map((f) => (
              <li
                key={f.stage}
                className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-3 text-sm"
              >
                <span className="text-[color:var(--text-2)]">
                  {STAGE_LABELS[f.stage]}
                </span>
                <span
                  className="h-2.5 rounded-pill bg-[var(--surface-3)]"
                  aria-hidden="true"
                >
                  <span
                    className="block h-2.5 rounded-pill bg-[var(--accent)]"
                    style={{ width: `${(f.count / maxFunnel) * 100}%` }}
                  />
                </span>
                <span className="text-right tabular-nums">{f.count}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {calls ? (
        <section className="panel p-4">
          <h2 className="text-sm font-semibold">Product context</h2>
          <p className="mt-1 text-xs text-[color:var(--text-3)]">
            Read-only. Where each product is, so calls can speak to it.
          </p>
          {products.length === 0 ? (
            <p className="mt-3 text-sm text-[color:var(--text-3)]">
              Nothing shared yet.
            </p>
          ) : (
            <ul className="mt-3 grid gap-2 sm:grid-cols-3">
              {products.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/sales/products/${p.id}`}
                    className="card block hover:border-[var(--accent)]!"
                  >
                    <span className="block text-sm font-medium">{p.name}</span>
                    {p.status ? (
                      <span className="mt-1 block text-xs capitalize text-[color:var(--text-3)]">
                        {p.status}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  )
}
