import Link from 'next/link'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard from '@/components/os/settings/SettingsCard'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { listTeamProducts, MODULES, NEVER_SHARED, ROLE_PRESETS, canUse } from '@/lib/auth/access'
import { listTeam, type TeamMemberRow } from '@/lib/auth/team'
import { USER_ROLE_LABELS } from '@/lib/types'

export const metadata = { title: 'Team' }
export const dynamic = 'force-dynamic'

const ROLE_TONE: Record<string, string> = { owner: 'status-accent', admin: 'status-accent', sales: 'status-green', team: 'status-amber' }

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
}

function canUseSummary(m: TeamMemberRow, productLabels: Map<string, string>) {
  if (!m.isSeat) return 'Everything'
  const areas = MODULES.filter((x) => canUse(m.modules, x.key)).map((x) => x.label)
  const prods = m.productSlugs.map((s) => productLabels.get(s) ?? s)
  return `${areas.length ? areas.join(', ') : 'Nothing switched on'}${prods.length ? ` · ${prods.join(', ')}` : ''}`
}

function status(m: TeamMemberRow) {
  if (m.hasSignedIn && m.lastSignInAt) {
    return `Signed in ${new Date(m.lastSignInAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
  }
  return m.invitedAt ? `Invited ${new Date(m.invitedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Not signed in'
}

export default async function TeamSettingsPage() {
  const { supabase, profile } = await requireSettingsAdmin()
  const products = await listTeamProducts(supabase)
  const team = await listTeam(products)
  const productLabels = new Map(products.map((p) => [p.slug, p.label]))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeading slug="team" />
        <Link href="/settings/team/new" className="btn btn-primary btn-sm mb-5">
          Invite person
        </Link>
      </div>

      <section className="os-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Can use</th>
                <th>Google</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {team.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-pill bg-[var(--accent-dim)] text-xs font-semibold text-[color:var(--accent-strong)]">
                        {initials(m.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold">{m.name}</p>
                        <p className="truncate text-xs text-[color:var(--text-3)]">{m.email}</p>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={`status-badge no-dot whitespace-nowrap ${ROLE_TONE[m.role] ?? 'status-grey'}`}>{USER_ROLE_LABELS[m.role]}</span>
                  </td>
                  <td className="min-w-[240px] text-sm text-[color:var(--text-2)]">{canUseSummary(m, productLabels)}</td>
                  <td>
                    {m.googleConnected ? (
                      <span className="status-badge no-dot status-green">Connected</span>
                    ) : (
                      <span className="status-badge no-dot status-grey">Not yet</span>
                    )}
                  </td>
                  <td className="td-num whitespace-nowrap">{status(m)}</td>
                  <td className="text-right">
                    {m.isSeat && m.id !== profile?.id ? (
                      <Link href={`/settings/team/${m.id}`} className="btn btn-secondary btn-sm">
                        Edit access
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <SettingsCard title="Roles" description="A role is a starting point. You can switch any area on or off per person.">
          <ul className="space-y-3 text-sm">
            <li className="flex gap-3">
              <span className="status-badge no-dot status-accent shrink-0">Owner</span>
              <span>Everything, including Books, banking, payroll and Settings.</span>
            </li>
            <li className="flex gap-3">
              <span className="status-badge no-dot status-green shrink-0">{ROLE_PRESETS.sales.label}</span>
              <span>{ROLE_PRESETS.sales.summary}</span>
            </li>
            <li className="flex gap-3">
              <span className="status-badge no-dot status-amber shrink-0">{ROLE_PRESETS.team.label}</span>
              <span>{ROLE_PRESETS.team.summary}</span>
            </li>
          </ul>
        </SettingsCard>
        <SettingsCard title="Never shared" description="Owner only, whatever the role. These never appear in anyone else's app.">
          <ul className="grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
            {NEVER_SHARED.map((x) => (
              <li key={x} className="text-[color:var(--text-2)]">{x}</li>
            ))}
          </ul>
        </SettingsCard>
      </div>
    </div>
  )
}
