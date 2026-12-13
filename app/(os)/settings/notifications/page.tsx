import { redirect } from 'next/navigation'
import NotificationsSettings from '@/components/notifications/NotificationsSettings'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard from '@/components/os/settings/SettingsCard'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { resolveNotificationSettings } from '@/lib/push/categories'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Notifications' }
export const dynamic = 'force-dynamic'

export default async function NotificationSettingsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  return (
    <div className="space-y-5">
      <SectionHeading slug="notifications" />
      <SettingsCard
        title="Push notifications"
        description="Alerts on your phone or computer. Turn them on for each device, then pick what you want to hear about. The bell in the app still shows everything."
      >
        <NotificationsSettings
          initialSettings={resolveNotificationSettings(profile.notification_settings)}
          isAdmin={roleIsAdmin(profile.role)}
        />
      </SettingsCard>
    </div>
  )
}
