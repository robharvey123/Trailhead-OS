import Link from 'next/link'
import { notFound } from 'next/navigation'
import TeamAccessForm from '@/components/os/settings/TeamAccessForm'
import TeamMemberActions from '@/components/os/settings/TeamMemberActions'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { isSeatRole, listTeamProducts } from '@/lib/auth/access'
import { getTeamMember, productContactCounts } from '@/lib/auth/team'

export const metadata = { title: 'Team access' }
export const dynamic = 'force-dynamic'

export default async function TeamMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ invited?: string }>
}) {
  const [{ id }, { invited }] = await Promise.all([params, searchParams])
  const { supabase, profile } = await requireSettingsAdmin()
  const products = await listTeamProducts(supabase)
  const [member, counts] = await Promise.all([getTeamMember(id, products), productContactCounts(products)])
  if (!member || !isSeatRole(member.role) || member.id === profile?.id) notFound()
  const firstName = member.name.split(/\s+/)[0] ?? member.name
  const initials = member.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')

  return (
    <div className="space-y-5">
      <Link href="/settings/team" className="text-sm font-medium text-[color:var(--accent-strong)]">← Team</Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-pill bg-[var(--accent-dim)] text-sm font-semibold text-[color:var(--accent-strong)]">
            {initials}
          </span>
          <div>
            <h2 className="os-section-title">{member.name}</h2>
            <p className="text-sm text-[color:var(--text-3)]">
              {member.email} · {member.hasSignedIn ? 'Has signed in' : 'Not signed in yet'} · Google {member.googleConnected ? 'connected' : 'not connected'}
            </p>
          </div>
        </div>
        <TeamMemberActions userId={member.id} firstName={firstName} hasSignedIn={member.hasSignedIn} />
      </div>
      {invited ? (
        <p className="os-card px-5 py-3 text-sm text-[color:var(--green-strong)]" role="status">
          {invited === 'emailed' ? `Invite emailed to ${member.email}.` : 'Login created, but the email did not send. Use Send sign-in link to try again.'}
        </p>
      ) : null}
      <TeamAccessForm
        mode="edit"
        userId={member.id}
        firstName={firstName}
        initialRole={member.role as 'sales' | 'team'}
        initialModules={member.modules}
        initialProducts={member.productSlugs}
        products={products}
        productCounts={counts}
      />
    </div>
  )
}
