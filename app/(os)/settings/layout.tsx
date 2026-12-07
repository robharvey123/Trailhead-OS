import type { ReactNode } from 'react'
import SettingsNav from '@/components/os/settings/SettingsNav'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'

/** Settings shell: one title, the section nav on the left, the section on the right. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)

  return (
    <div className="mx-auto w-full max-w-[1100px]">
      <PageHeader eyebrow="System" title="Settings" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[200px_minmax(0,1fr)] lg:gap-10">
        <aside className="min-w-0">
          <SettingsNav isAdmin={roleIsAdmin(profile?.role)} />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  )
}
