'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isNotificationKey, resolveNotificationSettings, type NotificationKey } from '@/lib/push/categories'

/** Turn one notification type on or off for the signed-in user. */
export async function updateNotificationSetting(
  category: NotificationKey,
  enabled: boolean
): Promise<{ error?: string }> {
  if (!isNotificationKey(category) || typeof enabled !== 'boolean') return { error: 'Unknown setting' }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  const { data: prof } = await supabase.from('profiles').select('notification_settings').eq('id', user.id).maybeSingle()
  const next = { ...resolveNotificationSettings(prof?.notification_settings), [category]: enabled }

  // profiles self-writes go through the service role (matches updateDisplayName).
  const admin = createAdminClient()
  const { error } = await admin.from('profiles').update({ notification_settings: next }).eq('id', user.id)
  if (error) return { error: error.message }

  revalidatePath('/settings/notifications')
  revalidatePath('/sales/settings')
  return {}
}
