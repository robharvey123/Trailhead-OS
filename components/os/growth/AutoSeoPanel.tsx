import { setAutoSeoAction } from '@/app/(os)/growth/fixes/actions'
import Link from 'next/link'
import { SEO_AGENT_SLUG } from '@/lib/growth/autopilot/agent'
import { AutoSeoSwitch } from './AutoSeoSwitch'

export interface AutoSeoSite {
  id: string
  name: string
  domain: string
  is_client: boolean
  repo?: string | null
  auto_seo?: boolean
}

function Row({ site, returnTo }: { site: AutoSeoSite; returnTo: string }) {
  const on = Boolean(site.auto_seo)
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-1.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-[color:var(--text)]">{site.name}</p>
        <p className="truncate text-xs text-[color:var(--text-3)]">{site.repo ? site.domain : 'No repo set, so nothing can be built'}</p>
      </div>
      <AutoSeoSwitch on={on} siteName={site.name} action={setAutoSeoAction.bind(null, site.id, !on, returnTo)} />
    </li>
  )
}

/** The switches: your own sites, then the sites you build for customers. */
export default function AutoSeoPanel({ sites, returnTo, stopped = null }: { sites: AutoSeoSite[]; returnTo: string; stopped?: string | null }) {
  const groups = [
    { title: 'Your sites', list: sites.filter((s) => !s.is_client) },
    { title: 'Customer websites', list: sites.filter((s) => s.is_client), empty: 'None yet. New customer sites start switched off.' },
  ]
  return (
    <section className="os-card p-5">
      <h2 className="text-lg font-semibold text-[color:var(--text)]">Automatic SEO</h2>
      <p className="mt-0.5 text-sm text-[color:var(--text-2)]">
        On: fixes are built, tested, put live and checked for you, and undone if they break the page. Off: nothing is built or goes live until you press a button. <Link href={`/agents/${SEO_AGENT_SLUG}`}>See every run</Link>
      </p>
      {stopped ? (
        <p className="mt-3 rounded-card border border-[var(--amber-strong)] bg-[var(--amber-dim)] px-4 py-3 text-sm text-[var(--amber-strong)]">
          {stopped} Nothing new is built or goes live by itself on any site until that changes on <Link href="/agents">Agents</Link>. The buttons here still work.
        </p>
      ) : null}
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title}>
            <h3 className="text-xs font-semibold text-[color:var(--text-2)]">{g.title}</h3>
            {g.list.length ? (
              <ul className="mt-2 divide-y divide-[color:var(--border)] rounded-card border border-[color:var(--border)]">
                {g.list.map((s) => (
                  <Row key={s.id} site={s} returnTo={returnTo} />
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-[color:var(--text-3)]">{g.empty ?? 'None yet.'}</p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
