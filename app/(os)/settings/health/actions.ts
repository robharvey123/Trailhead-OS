'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { runHealthCheck } from '@/lib/monitoring/health'

/** Mark an error fixed. If it happens again it reopens and emails straight away. */
export async function resolveErrorAction(formData: FormData): Promise<void> {
  const supabase = await createClient()
  await requireAdmin(supabase)
  const id = String(formData.get('id') ?? '')
  if (!id) return
  await supabase.from('app_errors').update({ resolved_at: new Date().toISOString() }).eq('id', id)
  revalidatePath('/settings/health')
}

/** Run the health check now (no email). */
export async function runHealthCheckAction(): Promise<void> {
  const supabase = await createClient()
  await requireAdmin(supabase)
  await runHealthCheck()
  revalidatePath('/settings/health')
}
