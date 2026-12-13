'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { resolvePlannerSettings, toMinutes } from '@/lib/planner/settings'

/** Save Settings > Day planner for the signed-in user. Values are range-checked on read too. */
export async function savePlannerSettings(form: FormData): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }

  const num = (k: string) => {
    const v = form.get(k)
    return typeof v === 'string' && v.trim() !== '' ? Number(v) : undefined
  }
  const str = (k: string) => {
    const v = form.get(k)
    return typeof v === 'string' ? v : undefined
  }
  const days = (k: string) => form.getAll(k).map((v) => Number(v))

  const raw = {
    dayStart: str('dayStart'),
    dayEnd: str('dayEnd'),
    lunchStart: str('lunchStart'),
    lunchMinutes: num('lunchMinutes'),
    salesStart: str('salesStart'),
    salesMinutes: num('salesMinutes'),
    salesDays: days('salesDays'),
    workDays: days('workDays'),
    bufferMinutes: num('bufferMinutes'),
    prepMinutes: num('prepMinutes'),
    adminThreshold: num('adminThreshold'),
    clientBlockMax: num('clientBlockMax'),
    autoPlan: form.get('autoPlan') === 'on',
    morningAt: str('morningAt'),
    autoReplan: form.get('autoReplan') === 'on',
    wrapUp: form.get('wrapUp') === 'on',
    googleWriteBack: form.get('googleWriteBack') === 'on',
    defaultMinutes: {
      urgent: num('default_urgent'),
      high: num('default_high'),
      normal: num('default_normal'),
      low: num('default_low'),
    },
  }
  if (raw.dayStart && raw.dayEnd && toMinutes(raw.dayEnd) - toMinutes(raw.dayStart) < 60) {
    return { error: 'The working day needs to be at least an hour long' }
  }
  const settings = resolvePlannerSettings(raw)

  const { error } = await supabase
    .from('planner_settings')
    .upsert({ user_id: user.id, settings, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) {
    if (/planner_settings/.test(error.message)) return { error: 'Run the day planner SQL first' }
    return { error: error.message }
  }
  revalidatePath('/settings/planner')
  revalidatePath('/today')
  return {}
}
