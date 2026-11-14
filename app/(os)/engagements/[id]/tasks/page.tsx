import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/ui/PageHeader'
import { BreadcrumbLabel } from '@/components/os/Breadcrumbs'
import { getCurrentProfile } from '@/lib/auth/roles'
import { listEngagementTasks } from '@/lib/db/engagement-tasks'
import { getTasksTimeTotals } from '@/lib/db/timesheet'
import { listPeople } from '@/lib/db/people'
import { mockupFontVars } from '@/lib/fonts'
import EngagementTasksClient from './EngagementTasksClient'

export const metadata = { title: 'Engagement tasks' }

export const dynamic = 'force-dynamic'

export default async function EngagementTasksPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  // RLS scopes this — a user with no access to the engagement gets null → 404.
  const { data: engagement } = await supabase.from('engagements').select('id, name').eq('id', id).maybeSingle()
  if (!engagement) notFound()

  const [tasks, people] = await Promise.all([
    listEngagementTasks(id, supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
  ])
  const minutesByTask = await getTasksTimeTotals(tasks.map((t) => t.id), supabase).catch(() => ({}))

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <BreadcrumbLabel segment={id} label={engagement.name} />
      <PageHeader back={{ href: `/engagements/${id}`, label: engagement.name }} title="Tasks" />
      <div className="panel overflow-hidden">
        <div className="p-6">
          <EngagementTasksClient
            engagementId={id}
            initialTasks={tasks}
            minutesByTask={minutesByTask}
            people={people.map((p) => ({ id: p.id, name: p.full_name }))}
            backHref={`/engagements/${id}/tasks`}
          />
        </div>
      </div>
    </div>
  )
}
