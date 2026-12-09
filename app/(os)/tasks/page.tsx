import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { listTaskListRows } from '@/lib/db/engagement-tasks'
import { listPeople } from '@/lib/db/people'
import { listEngagements } from '@/lib/db/engagements'
import { londonTodayKey } from '@/lib/tasks/dates'
import { mockupFontVars } from '@/lib/fonts'
import PageHeader from '@/components/ui/PageHeader'
import TasksClient from './TasksClient'

export const metadata = { title: 'Tasks' }

export const dynamic = 'force-dynamic'

const ENDED_PROJECT_STATUSES = new Set(['completed', 'cancelled'])

// /tasks is the one list of engagement_tasks: grouped by when they're due, with
// quick add, one-tap done, reschedule and bulk edit. /my-work redirects here and
// /my-work/[id] is still the task page.
export default async function TasksPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  if (!profile.person_id) {
    return (
      <div className={`thmock ${mockupFontVars}`}>
        <PageHeader title="Tasks" />
        <div className="panel p-6">
          <p className="text-[13px] text-[var(--text-2)]">
            Your login isn’t linked to a person record yet, so there are no tasks to show. Ask an admin to link one.
          </p>
        </div>
      </div>
    )
  }

  const [tasks, people, engagements, projectsRes] = await Promise.all([
    listTaskListRows(supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
    listEngagements({ status: 'Active' }, supabase).catch(() => []),
    supabase.from('projects').select('id, name, engagement_id, status').order('name'),
  ])

  const projects = ((projectsRes.data ?? []) as { id: string; name: string; engagement_id: string | null; status: string | null }[])
    .filter((p) => !ENDED_PROJECT_STATUSES.has(p.status ?? ''))
    .map((p) => ({ id: p.id, name: p.name, engagement_id: p.engagement_id }))

  const me = people.find((p) => p.id === profile.person_id)

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <TasksClient
        tasks={tasks}
        todayKey={londonTodayKey()}
        me={{
          personId: profile.person_id,
          fullName: me?.full_name ?? profile.display_name ?? '',
          // In a one-operator business an unassigned task is the owner's, the
          // same rule the dashboard uses. Everyone else sees only their own.
          ownsUnassigned: roleIsAdmin(profile.role),
        }}
        people={people.map((p) => ({ id: p.id, name: p.full_name }))}
        projects={projects}
        engagements={engagements.map((e) => ({ id: e.id, name: e.name }))}
      />
    </div>
  )
}
