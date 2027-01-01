import Link from 'next/link'
import { getSeoSites } from '@/lib/db/growth'
import { getAccounts } from '@/lib/db/accounts'
import { getWorkstreams } from '@/lib/db/workstreams'
import { createClient } from '@/lib/supabase/server'
import { createSeoSiteAction } from './actions'
import PageHeader from '@/components/ui/PageHeader'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import { countWaitingFixes, getFixCountsBySite } from '@/lib/db/seo-fixes'

export const metadata = { title: 'Growth sites' }

const STALE_MS = 36 * 60 * 60 * 1000

type Health = { label: string; detail: string; className: string; dot: string }

/** One plain status per site: is its Google data flowing? */
function siteHealth(
  site: { gsc_property: string | null; last_gsc_sync_at: string | null; last_gsc_error?: string | null },
  now: number
): Health {
  if (!site.gsc_property) {
    return { label: 'Not connected', detail: 'Add its Search Console property in Settings.', className: 'text-[color:var(--text-2)]', dot: 'bg-[color:var(--text-3)]' }
  }
  if (site.last_gsc_error) {
    return { label: 'Not updating', detail: site.last_gsc_error, className: 'text-[var(--red-strong)]', dot: 'bg-[var(--red)]' }
  }
  if (!site.last_gsc_sync_at) {
    return { label: 'Waiting for first data', detail: 'Google data loads overnight, or open the site and press Refresh Google data.', className: 'text-[color:var(--text-2)]', dot: 'bg-[color:var(--text-3)]' }
  }
  const when = new Date(site.last_gsc_sync_at)
  const updated = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })
  if (now - when.getTime() > STALE_MS) {
    return { label: 'Out of date', detail: `Last updated ${updated}.`, className: 'text-amber-700', dot: 'bg-amber-500' }
  }
  return { label: 'Up to date', detail: `Google data updated ${updated}.`, className: 'text-[var(--emerald-strong)]', dot: 'bg-[var(--emerald)]' }
}

const INPUT_CLASS =
  'os-input w-full px-4 py-2.5 text-sm'

export default async function GrowthPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>
}) {
  const resolved = searchParams ? await searchParams : undefined
  // eslint-disable-next-line react-hooks/purity -- server component, one read per request
  const now = Date.now()
  const supabase = await createClient()
  const [sites, accounts, workstreams, waiting] = await Promise.all([
    getSeoSites(supabase).catch(() => []),
    getAccounts({}, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    countWaitingFixes(supabase).catch(() => 0),
  ])
  const fixCounts = await getFixCountsBySite(supabase).catch(() => new Map<string, { waiting: number; queued: number }>())

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Growth"
        title="Sites"
        description="Every site Growth watches. Open one for its full Google detail, its keywords and its settings."
        tabs={<GrowthTabs active="/growth" waiting={waiting} />}
      />

      {resolved?.error ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          {resolved.error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {sites.map((site) => (
          <Link
            key={site.id}
            href={`/growth/${site.id}`}
            className="block rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-6 shadow-[var(--shadow-sm)] transition hover:border-[color:var(--border-light)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium text-[color:var(--text)]">{site.name}</p>
                <p className="mt-1 text-sm text-[color:var(--text-2)]">{site.domain}</p>
                <p className={`mt-1 text-xs font-medium ${site.auto_seo ? 'text-[var(--emerald-strong)]' : 'text-[color:var(--text-3)]'}`}>
                  Automatic SEO {site.auto_seo ? 'on' : 'off'}
                </p>
              </div>
              {site.is_client ? (
                <span className="rounded-chip border border-[color:var(--accent)] bg-[var(--accent-dim)] px-3 py-1 text-xs font-medium text-[color:var(--accent-strong)]">
                  Client{site.account_name ? ` · ${site.account_name}` : ''}
                </span>
              ) : (
                <span className="rounded-chip border border-[color:var(--border)] px-3 py-1 text-xs text-[color:var(--text-2)]">
                  Internal
                </span>
              )}
            </div>
            {(() => {
              const health = siteHealth(site, now)
              const counts = fixCounts.get(site.id) ?? { waiting: 0, queued: 0 }
              return (
                <>
                  <div className="mt-4 flex items-start gap-2">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${health.dot}`} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className={`text-sm font-medium ${health.className}`}>{health.label}</p>
                      <p className="line-clamp-2 text-xs text-[color:var(--text-3)]">{health.detail}</p>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[color:var(--border)] pt-3 text-center">
                    <div>
                      <p className={`text-lg font-semibold tabular-nums ${counts.waiting > 0 ? 'text-[var(--red-strong)]' : 'text-[color:var(--text)]'}`}>{counts.waiting}</p>
                      <p className="text-[11px] text-[color:var(--text-3)]">fixes need you</p>
                    </div>
                    <div>
                      <p className="text-lg font-semibold tabular-nums text-[color:var(--text)]">{counts.queued}</p>
                      <p className="text-[11px] text-[color:var(--text-3)]">fixes up next</p>
                    </div>
                    <div>
                      <p className="text-lg font-semibold tabular-nums text-[color:var(--text)]">{site.keyword_count}</p>
                      <p className="text-[11px] text-[color:var(--text-3)]">searches found</p>
                    </div>
                  </div>
                </>
              )
            })()}
          </Link>
        ))}
        {sites.length === 0 ? (
          <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)] md:col-span-2">
            No sites yet — add engineeros.uk below to start the engine.
          </div>
        ) : null}
      </div>

      <details className="os-card p-6" open={sites.length === 0}>
        <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">
          Add a site
        </summary>
        <form action={createSeoSiteAction} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block text-sm">
            <span className="field-label">Name</span>
            <input name="name" required placeholder="Engineer OS" className={`mt-1.5 ${INPUT_CLASS}`} />
          </label>
          <label className="block text-sm">
            <span className="field-label">Domain</span>
            <input name="domain" required placeholder="engineeros.uk" className={`mt-1.5 ${INPUT_CLASS}`} />
          </label>
          <label className="block text-sm">
            <span className="field-label">Search Console property</span>
            <input
              name="gsc_property"
              placeholder="sc-domain:engineeros.uk"
              className={`mt-1.5 ${INPUT_CLASS}`}
            />
            <span className="mt-1 block text-xs text-[color:var(--text-3)]">
              `sc-domain:example.uk` for a domain property, or the full URL for a URL-prefix property.
            </span>
          </label>
          <label className="block text-sm">
            <span className="field-label">Workstream</span>
            <select name="workstream_id" defaultValue="" className={`mt-1.5 ${INPUT_CLASS}`}>
              <option value="">None</option>
              {workstreams.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm md:col-span-2">
            <span className="field-label">
              Ideal customer profile — who should find this site?
            </span>
            <textarea
              name="icp"
              rows={2}
              placeholder="UK fire & security / electrical contractors, 5-30 engineers, currently on paper or JobLogic…"
              className={`mt-1.5 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-sm md:col-span-2">
            <span className="field-label">Brand voice</span>
            <textarea
              name="brand_voice"
              rows={2}
              placeholder="Plain-spoken, practical, British English, no hype…"
              className={`mt-1.5 ${INPUT_CLASS}`}
            />
          </label>
          <div className="flex flex-wrap items-end gap-4 md:col-span-2">
            <label className="flex items-center gap-2 text-sm text-[color:var(--text-2)]">
              <input type="checkbox" name="is_client" />
              Client site
            </label>
            <label className="block grow text-sm">
              <span className="field-label">CRM account (required for client sites)</span>
              <select name="client_account_id" defaultValue="" className={`mt-1.5 ${INPUT_CLASS}`}>
                <option value="">—</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              className="btn btn-primary"
            >
              Add site
            </button>
          </div>
        </form>
      </details>
    </div>
  )
}
