import { redirect } from 'next/navigation'
import TodayClient from '@/components/os/planner/TodayClient'
import { getCurrentProfile } from '@/lib/auth/roles'
import { eventSignature, getDayPlan, loadDayEvents, loadPlannerSettings } from '@/lib/planner/service'
import { toMinutes } from '@/lib/planner/settings'
import { londonTodayKey } from '@/lib/tasks/dates'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'My day' }
export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  const params = await searchParams
  const todayKey = londonTodayKey()
  const dateKey = params.date && DATE_RE.test(params.date) ? params.date : todayKey

  const [view, settings, events] = await Promise.all([
    getDayPlan(supabase, profile.id, dateKey),
    loadPlannerSettings(supabase, profile.id),
    loadDayEvents(supabase, profile.id, dateKey).catch(() => null),
  ])

  const calendarChanged = Boolean(view.plan && events && (view.plan.event_signature ?? '') !== eventSignature(events))

  return (
    <TodayClient
      dateKey={dateKey}
      todayKey={todayKey}
      nowIso={new Date().toISOString()}
      plan={view.plan}
      blocks={view.blocks}
      needsSql={view.needsSql}
      calendarChanged={calendarChanged}
      dayStart={toMinutes(settings.dayStart)}
      dayEnd={toMinutes(settings.dayEnd)}
    />
  )
}
