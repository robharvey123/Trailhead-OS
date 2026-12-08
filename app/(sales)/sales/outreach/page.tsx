import PageHeader from '@/components/ui/PageHeader'
import { requireModule } from '@/lib/auth/seat-guard'
import { listSeatCampaigns } from '@/lib/sales/team-data'
import { createClient } from '@/lib/supabase/server'
import { OUTREACH_CAMPAIGN_STATUS_LABELS, type OutreachCampaignStatus } from '@/lib/types'

export const metadata = { title: 'Outreach' }
export const dynamic = 'force-dynamic'

const TONE: Record<string, string> = { running: 'status-accent', completed: 'status-green', paused: 'status-amber', draft: 'status-grey', cancelled: 'status-grey' }

function pct(n: number, d: number) {
  return d ? `${Math.round((n / d) * 100)}%` : '0%'
}

export default async function SeatOutreachPage() {
  await requireModule('outreach')
  const supabase = await createClient()
  const campaigns = await listSeatCampaigns(supabase)

  return (
    <div className="space-y-5">
      <PageHeader title="Outreach" description="Email campaigns for your products: how far each has got and who replied." />
      {campaigns.length === 0 ? (
        <div className="os-card px-5 py-6 text-sm text-[color:var(--text-3)]">No campaigns for your products yet.</div>
      ) : (
        <div className="space-y-4">
          {campaigns.map((c) => {
            const progress = c.recipients ? Math.min(100, Math.round((c.sent / Math.max(c.recipients, 1)) * 100)) : 0
            return (
              <section key={c.id} className="os-card px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[color:var(--text)]">{c.name}</h2>
                    <p className="text-sm text-[color:var(--text-3)]">
                      {c.started_at ? `Started ${new Date(c.started_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Not started'}
                    </p>
                  </div>
                  <span className={`status-badge no-dot ${TONE[c.status] ?? 'status-grey'}`}>
                    {OUTREACH_CAMPAIGN_STATUS_LABELS[c.status as OutreachCampaignStatus] ?? c.status}
                  </span>
                </div>
                <div className="mt-4 h-1.5 overflow-hidden rounded-pill bg-[var(--surface-3)]">
                  <div className="h-full bg-[var(--blue)]" style={{ width: `${progress}%` }} />
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {[
                    ['Recipients', c.recipients],
                    ['Sent', c.sent],
                    ['Opened', `${c.opened} · ${pct(c.opened, c.delivered || c.sent)}`],
                    ['Replied', c.replied],
                    ['Stopped', c.stopped],
                  ].map(([k, v]) => (
                    <div key={String(k)}>
                      <dt className="stat-label">{k}</dt>
                      <dd className="mt-1 font-semibold text-[color:var(--text)]">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
