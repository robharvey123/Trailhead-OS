import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import SalesShell from '@/components/sales/SalesShell'
import { getCurrentProfile, roleCanUseSales, roleIsSales } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { mockupFontVars } from '@/lib/fonts'
import { USER_ROLE_LABELS } from '@/lib/types'
import { canUse, getAccessFor, SALES_PAGE_MODULES } from '@/lib/auth/access'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { template: '%s | Trailhead OS', absolute: 'Sales | Trailhead OS' },
  robots: { index: false, follow: false },
}

/**
 * /sales/* is for the Sales Lead seat, plus owner/admin (to see what the seat
 * sees). Middleware already keeps the seat inside /sales; this keeps other
 * roles (employee, contractor) out of it.
 */
export default async function SalesLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase).catch(() => null)
  if (!profile) redirect('/login?next=/sales/dashboard')
  if (!roleCanUseSales(profile.role)) redirect('/dashboard')
  const access = await getAccessFor(supabase, profile.id, profile.role)
  const allowedHrefs = Object.entries(SALES_PAGE_MODULES)
    .filter(([, key]) => key === null || canUse(access.modules, key))
    // Approving a lead writes contacts, so Leads needs Enquiries at edit level.
    .filter(([href]) => href !== '/sales/leads' || canUse(access.modules, 'enquiries', 'edit'))
    .map(([href]) => href)
  // Meetings follow the seat's areas; any of these switches lets them read the ones filed there.
  if ((['projects', 'tasks', 'contacts'] as const).some((k) => canUse(access.modules, k))) allowedHrefs.push('/sales/meetings')

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <SalesShell displayName={profile.display_name} isOwnerView={!roleIsSales(profile.role)} allowedHrefs={allowedHrefs} roleLabel={USER_ROLE_LABELS[profile.role]}>
        {children}
      </SalesShell>
    </div>
  )
}
