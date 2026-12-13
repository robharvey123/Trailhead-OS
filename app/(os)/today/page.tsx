import { redirect } from 'next/navigation'
import TodayClient from '@/components/os/planner/TodayClient'
import { getCurrentProfile } from '@/lib/auth/roles'
import { eventSignature, getDayPlan, loadDayEvents, loadPlannerSettings } from '@/lib/planner/service'
import { toMinutes } from '@/lib/planner/settings'
import { londonTodayKey } from '@/lib/tasks/dates'
import { planTaskIds } from '@/lib/planner/auto-rules'
import { minutesOnDay } from '@/lib/planner/time'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'My day' }
export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ date?: string; wrap?: string }> }) {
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

  // Wrap-up: past days, today after the working day, or when asked for (the evening push links here).
  const nowMinute = minutesOnDay(new Date().toISOString(), dateKey)
  const wrapDue = Boolean(view.plan && view.blocks.length && (dateKey < todayKey || (dateKey === todayKey && nowMinute >= toMinutes(settings.dayEnd))))
  const ids = planTaskIds(view.blocks)
  let openTaskIds: string[] = []
  if (ids.length) {
    const { data } = await supabase.from('engagement_tasks').select('id').in('id', ids).in('status', ['backlog', 'in_progress', 'review'])
    openTaskIds = (data ?? []).map((r) => r.id as string)
  }

  const calendarChanged = Boolean(view.plan && events && (view.plan.event_signature ?? '') !== eventSignature(events))

  return (
    <TodayClient
      key={dateKey}
      dateKey={dateKey}
      todayKey={todayKey}
      nowIso={new Date().toISOString()}
      plan={view.plan}
      blocks={view.blocks}
      needsSql={view.needsSql}
      calendarChanged={calendarChanged}
      dayStart={toMinutes(settings.dayStart)}
      dayEnd={toMinutes(settings.dayEnd)}
      openTaskIds={openTaskIds}
      wrapOpen={wrapDue || params.wrap === '1'}
      autoPlan={settings.autoPlan}
      morningAt={settings.morningAt}
    />
  )
}
