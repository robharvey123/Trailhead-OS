import Link from 'next/link'
import TeamAccessForm from '@/components/os/settings/TeamAccessForm'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { listTeamProducts } from '@/lib/auth/access'
import { productContactCounts } from '@/lib/auth/team'

export const metadata = { title: 'Invite person' }
export const dynamic = 'force-dynamic'

export default async function InviteTeamMemberPage() {
  const { supabase } = await requireSettingsAdmin()
  const products = await listTeamProducts(supabase)
  const counts = await productContactCounts(products)
  return (
    <div className="space-y-5">
      <div>
        <Link href="/settings/team" className="text-sm font-medium text-[color:var(--accent-strong)]">← Team</Link>
        <h2 className="os-section-title mt-2">Invite person</h2>
        <p className="mt-1 text-sm text-[color:var(--text-2)]">Set what they can use before they sign in.</p>
      </div>
      <TeamAccessForm mode="invite" products={products} productCounts={counts} />
    </div>
  )
}
