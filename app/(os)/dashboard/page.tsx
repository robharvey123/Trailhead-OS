import Link from 'next/link'
import { redirect } from 'next/navigation'
import ActiveProjectTasks from '@/components/os/ActiveProjectTasks'
import DailyBriefClient from '@/components/os/DailyBriefClient'
import PortfolioOverview from '@/components/os/PortfolioOverview'
import { getDailyBriefData } from '@/lib/db/daily-brief'
import { getPortfolioOverview } from '@/lib/db/portfolio'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import CashPosition from '@/components/os/CashPosition'
import { getCashPosition } from '@/lib/db/bank'
import FollowUpsCard from '@/components/os/FollowUpsCard'
import { listUpcomingReminders } from '@/lib/db/engagement-tasks'
import TodayPlanCard from '@/components/os/planner/TodayPlanCard'
import { getDayPlan } from '@/lib/planner/service'
import { londonTodayKey } from '@/lib/tasks/dates'

export const metadata = { title: 'Dashboard' }

function formatDate(value: Date) {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export default async function DashboardPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayLabel = formatDate(today)
  const profile = await getCurrentProfile(supabase)
  const planDateKey = londonTodayKey()
  const [dailyBrief, portfolio, cash, reminders, dayPlan] = await Promise.all([
    getDailyBriefData(user.id, profile?.person_id ?? null, today, supabase),
    getPortfolioOverview(supabase).catch(() => null),
    // Bank data is owner/admin only; null until Revolut has synced once.
    roleIsAdmin(profile?.role) ? getCashPosition(supabase).catch(() => null) : Promise.resolve(null),
    listUpcomingReminders(profile?.person_id ?? null, 7, supabase).catch(() => []),
    // Null before the day planner SQL is run, so the card stays hidden.
    getDayPlan(supabase, user.id, planDateKey).then((v) => (v.needsSql ? null : v)).catch(() => null),
  ])

  // How many changes Claude made today, for the activity strip.
  let coworkChangesToday = 0
  try {
    const { count } = await supabase
      .from('cowork_activity')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', today.toISOString())
    coworkChangesToday = count ?? 0
  } catch {}

  return (
    // DailyBriefClient owns the page header (its description is live state) and
    // the two-column layout; these server-rendered blocks slot into it.
    <DailyBriefClient
      today={todayLabel}
      initialData={dailyBrief}
      top={
        <>
          {dayPlan ? <TodayPlanCard todayKey={planDateKey} nowIso={new Date().toISOString()} plan={dayPlan.plan} blocks={dayPlan.blocks} /> : null}
          {coworkChangesToday > 0 ? (
        <Link
          href="/settings/activity"
          className="flex items-center justify-between gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 text-sm text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text)]"
        >
          <span>Claude made {coworkChangesToday} change{coworkChangesToday === 1 ? '' : 's'} today</span>
          <span className="text-xs text-[color:var(--text-3)]">Review →</span>
        </Link>
          ) : null}
        </>
      }
      lead={cash ? <CashPosition data={cash} /> : null}
      aside={
        <>
          {reminders.length ? <FollowUpsCard reminders={reminders} now={new Date().toISOString()} /> : null}
          {portfolio ? <PortfolioOverview data={portfolio} /> : null}
          <ActiveProjectTasks />
        </>
      }
    />
  )
}
