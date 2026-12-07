import { redirect } from 'next/navigation'

/** Push notifications now sit on the account page. */
export default function NotificationSettingsPage() {
  redirect('/settings/account')
}
