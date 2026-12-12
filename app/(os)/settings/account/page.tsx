import Link from 'next/link'
import { redirect } from 'next/navigation'
import NotificationsSettings from '@/components/notifications/NotificationsSettings'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field, ReadOnlyField } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { USER_ROLE_LABELS, type NotificationSettings } from '@/lib/types'
import { saveProfile } from '../actions'

export const metadata = { title: 'Your account' }
export const dynamic = 'force-dynamic'

const NOTIFICATION_DEFAULTS: NotificationSettings = {
  push_direct_message: true,
  push_mention: true,
  push_task_assigned: true,
  push_new_email: true,
  push_reminders: true,
  email_reminders: true,
}

export default async function AccountSettingsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  let personName: string | null = null
  if (profile.person_id) {
    const { data } = await supabase.from('people').select('full_name').eq('id', profile.person_id).maybeSingle()
    personName = (data?.full_name as string | undefined) ?? null
  }
  const notifications = { ...NOTIFICATION_DEFAULTS, ...(profile.notification_settings ?? {}) }

  return (
    <div className="space-y-5">
      <SectionHeading slug="account" />

      <SettingsCard title="Profile" description="Your name as it shows on tasks, notes and emails you send.">
        <SettingsForm save={saveProfile}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Full name">
              <input name="full_name" defaultValue={personName ?? profile.display_name ?? ''} className="os-input w-full" required />
            </Field>
            <ReadOnlyField label="Sign-in email" value={user?.email ?? 'Unknown'} />
            <ReadOnlyField label="Role" value={USER_ROLE_LABELS[profile.role]} hint="Roles are managed by an admin." />
            <ReadOnlyField label="Linked person" value={personName ?? 'Not linked'} />
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Push notifications" description="Alerts on this device for the things you pick.">
        <NotificationsSettings initialSettings={notifications} />
      </SettingsCard>

      {roleIsAdmin(profile.role) ? (
        <SettingsCard
          title="Team access"
          description="Invite people to Trailhead OS and set what they can use."
          actions={
            <Link href="/settings/team" className="btn btn-secondary btn-sm">
              Manage team
            </Link>
          }
        />
      ) : null}
    </div>
  )
}
