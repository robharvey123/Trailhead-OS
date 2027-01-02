import Link from 'next/link'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import PageHeader from '@/components/ui/PageHeader'
import { PendingButton } from '@/components/growth/PendingButton'
import { getSeoSites } from '@/lib/db/growth'
import { createClient } from '@/lib/supabase/server'
import { parsePlan, type WeeklyPlan } from '@/lib/growth/weekly-plan'
import { sendBackPlanAction, signOffPlanAction } from './actions'

export const dynamic = 'force-dynamic'

const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const STATUS = {
  proposed: { label: 'Waiting for your sign-off', className: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' },
  signed_off: { label: 'Signed off', className: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' },
  declined: { label: 'Sent back', className: 'bg-[var(--surface-2)] text-[color:var(--text-2)]' },
}

interface SiteRef {
  id: string
  name: string
  auto_seo?: boolean
}

function Points({ title, points }: { title: string; points: string[] }) {
  if (points.length === 0) return null
  return (
    <div>
      <h4 className="text-xs font-semibold text-[color:var(--text-2)]">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[color:var(--text)]">
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  )
}

/** One site's week: what happened, then what is recommended, then the work to tick. */
function SiteSection({ plan, site, open }: { plan: WeeklyPlan; site: SiteRef; open: boolean }) {
  const review = plan.review.find((r) => r.site_id === site.id)
  const strategy = plan.strategy.find((s) => s.site_id === site.id)
  const items = plan.items.filter((i) => i.site_id === site.id)
  if (!review && !strategy && items.length === 0) return null
  return (
    <section className="os-card space-y-4 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold text-[color:var(--text)]">{site.name}</h3>
        {!site.auto_seo ? <span className="text-xs text-[color:var(--text-3)]">Automatic SEO is off, so signed-off work waits for you to press Build</span> : null}
      </div>
      {review ? (
        <div className="space-y-3">
          {review.numbers ? <p className="text-sm text-[color:var(--text-2)]">{review.numbers}</p> : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Points title="What worked" points={review.worked} />
            <Points title="What did not" points={review.did_not} />
          </div>
        </div>
      ) : null}
      {strategy ? (
        <div className="rounded-card bg-[var(--accent-dim)] p-4">
          <p className="text-xs font-semibold text-[color:var(--accent-strong)]">Recommended focus</p>
          <p className="mt-1 text-sm font-medium text-[color:var(--text)]">{strategy.focus}</p>
          {strategy.why ? <p className="mt-1 text-sm text-[color:var(--text-2)]">{strategy.why}</p> : null}
          {strategy.change ? (
            <p className="mt-1 text-sm text-[color:var(--text-2)]">
              <span className="font-medium text-[color:var(--text)]">What changes:</span> {strategy.change}
            </p>
          ) : null}
        </div>
      ) : null}
      {items.length > 0 ? (
        <ul className="divide-y divide-[color:var(--border)] rounded-card border border-[color:var(--border)]">
          {items.map((item) => (
            <li key={item.key} className="p-4">
              <label className={`flex items-start gap-3 ${open ? 'cursor-pointer' : ''}`}>
                {open ? (
                  <input type="checkbox" name="item" value={item.key} defaultChecked className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]" />
                ) : (
                  <span className={`mt-0.5 w-20 shrink-0 text-xs font-medium ${item.accepted ? 'text-[var(--emerald-strong)]' : 'text-[color:var(--text-3)]'}`}>
                    {item.accepted ? 'Queued' : 'Left out'}
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-[color:var(--text)]">{item.title}</span>
                  {item.why ? <span className="mt-0.5 block text-sm text-[color:var(--text-2)]">{item.why}</span> : null}
                  {item.not_before ? <span className="mt-0.5 block text-xs text-[color:var(--text-3)]">Starts {day(item.not_before)}</span> : null}
                </span>
              </label>
              <details className={`mt-2 text-sm ${open ? 'pl-8' : 'pl-[92px]'}`}>
                <summary className="cursor-pointer text-xs text-[color:var(--accent-strong)]">What will be built</summary>
                <p className="mt-2 whitespace-pre-wrap text-[color:var(--text-2)]">{item.detail}</p>
                {item.evidence ? <p className="mt-2 whitespace-pre-wrap text-xs text-[color:var(--text-3)]">{item.evidence}</p> : null}
              </details>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

export default async function GrowthPlanPage({ searchParams }: { searchParams?: Promise<{ notice?: string; error?: string; week?: string }> }) {
  const resolved = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const [{ data: rawPlans, error }, sites] = await Promise.all([
    supabase.from('seo_weekly_plans').select('*').order('week_start', { ascending: false }).limit(12),
    getSeoSites(supabase).catch(() => []),
  ])
  const plans = (rawPlans ?? []).map((raw) => ({ plan: parsePlan(raw), version: String(raw.updated_at) }))
  const current = plans.find((p) => p.plan.week_start === resolved?.week) ?? plans[0]
  const plan = current?.plan
  const open = plan?.status === 'proposed' && current === plans[0]
  const failed = resolved?.error ?? error?.message

  const body = plan ? sites.map((s) => <SiteSection key={s.id} plan={plan} site={s} open={open} />) : null

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Growth"
        title="Weekly plan"
        description="Each Monday: what the last week did in Google, and what to do next on each site. Nothing here is built until you sign it off."
        tabs={<GrowthTabs active="/growth/plan" />}
      />
      {resolved?.notice ? (
        <div className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3 text-sm text-[color:var(--accent-strong)]">{resolved.notice}</div>
      ) : null}
      {failed ? <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">{failed}</div> : null}

      {!plan ? (
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">The first weekly plan arrives on Monday morning. You get an email when it is ready.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold text-[color:var(--text)]">Week of {day(plan.week_start)}</h2>
            <span className={`rounded-chip px-3 py-1 text-xs font-medium ${STATUS[plan.status].className}`}>{STATUS[plan.status].label}</span>
          </div>
          <p className="max-w-3xl text-base text-[color:var(--text)]">{plan.headline}</p>
          {!open && plan.rob_note ? (
            <p className="max-w-3xl rounded-card bg-[var(--surface-2)] px-4 py-3 text-sm text-[color:var(--text)]">
              <span className="font-semibold">Your note:</span> {plan.rob_note}
            </p>
          ) : null}

          {open ? (
            <form className="space-y-6">
              <input type="hidden" name="version" value={current.version} />
              {body}
              <div className="os-card space-y-4 p-5">
                <div>
                  <h3 className="text-lg font-semibold text-[color:var(--text)]">Sign it off</h3>
                  <p className="mt-0.5 text-sm text-[color:var(--text-2)]">
                    Untick anything you do not want. Signing off queues the ticked work and sets the focus for the daily fixes this week.
                  </p>
                </div>
                <label className="block text-sm text-[color:var(--text-2)]">
                  Note (needed only if you send it back)
                  <textarea name="note" rows={3} maxLength={2000} className="os-textarea mt-1 w-full px-3 py-2 text-sm" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <PendingButton variant="primary" pendingLabel="Signing off…" formAction={signOffPlanAction.bind(null, plan.id)}>
                    Sign off the plan
                  </PendingButton>
                  <PendingButton pendingLabel="Sending back…" formAction={sendBackPlanAction.bind(null, plan.id)}>
                    Send it back with my note
                  </PendingButton>
                </div>
              </div>
            </form>
          ) : (
            <div className="space-y-6">{body}</div>
          )}

          {plans.length > 1 ? (
            <nav aria-label="Earlier weeks" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[color:var(--text-2)]">Weeks:</span>
              {plans.map((p) => (
                <Link
                  key={p.plan.id}
                  href={`/growth/plan?week=${p.plan.week_start}`}
                  aria-current={p === current ? 'page' : undefined}
                  className={`rounded-chip border px-3 py-1 text-xs ${p === current ? 'border-[color:var(--accent)] text-[color:var(--accent-strong)]' : 'border-[color:var(--border)] text-[color:var(--text-2)]'}`}
                >
                  {day(p.plan.week_start)}
                </Link>
              ))}
            </nav>
          ) : null}
        </>
      )}
    </div>
  )
}
