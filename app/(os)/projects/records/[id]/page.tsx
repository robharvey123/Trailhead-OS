import { driveConfigured } from '@/lib/google/drive'
import { notFound } from 'next/navigation'
import { getProjectById } from '@/lib/db/projects'
import { listEngagements } from '@/lib/db/engagements'
import { listProjectTasks } from '@/lib/db/engagement-tasks'
import { getTasksTimeTotals, listTimeEntries } from '@/lib/db/timesheet'
import { listPeople } from '@/lib/db/people'
import { londonTodayIso } from '@/lib/engagements/periods'
import type { TimeLedgerEngagement } from '@/components/time/TimeLedger'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { mockupFontVars } from '@/lib/fonts'
import ProjectDetailClient from '@/components/os/projects/ProjectDetailClient'
import ProjectDetailsPanel from '@/components/os/projects/ProjectDetailsPanel'
import MeetingsTimeline from '@/components/os/MeetingsTimeline'
import { listMeetingsForProject } from '@/lib/db/meetings'

export const metadata = { title: 'Project' }

export default async function ProjectDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const project = await getProjectById(id, supabase).catch(() => null)
  if (!project) notFound()

  const profile = await getCurrentProfile(supabase).catch(() => null)
  const isAdmin = roleIsAdmin(profile?.role)

  const [engagements, projectTasks, people, projectTime, importsRes, meetings] = await Promise.all([
    listEngagements({ excludeTerminal: true }, supabase).catch(() => []),
    listProjectTasks(id, supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
    listTimeEntries({ project_id: id, limit: 2000 }, supabase).catch(() => []),
    isAdmin
      ? supabase.from('roadmap_imports').select('id, source_filename, status, task_count_committed, created_at').eq('project_id', id).order('created_at', { ascending: false }).limit(10)
      : Promise.resolve({ data: [] }),
    listMeetingsForProject(id, supabase).catch(() => []),
  ])

  // The linked engagement: for the header chip, the ledger's billing months and the task board.
  let ledgerEngagement: TimeLedgerEngagement | null = null
  if (project.engagement_id) {
    const { data } = await supabase
      .from('engagements')
      .select('id, code, name, included_hours_monthly, end_client_account_id, start_date, billing_month_start_day')
      .eq('id', project.engagement_id)
      .maybeSingle()
    ledgerEngagement = (data as TimeLedgerEngagement | null) ?? null
  }

  const minutesByTask = await getTasksTimeTotals(projectTasks.map((t) => t.id), supabase).catch(() => ({}))

  // Milestone dependents = legacy tasks soft-linked via custom_fields.milestone_id (no FK).
  const milestoneDependentCounts: Record<string, number> = {}
  for (const t of project.tasks ?? []) {
    const mid = (t.custom_fields?.milestone_id ?? t.custom_fields?.milestoneId) as string | undefined
    if (mid) milestoneDependentCounts[mid] = (milestoneDependentCounts[mid] ?? 0) + 1
  }

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <ProjectDetailClient
        project={{
          id: project.id,
          name: project.title || project.name,
          description: project.description,
          brief: project.brief,
          status: project.status,
          owner: project.owner,
          start_date: project.start_date,
          end_date: project.end_date,
          estimated_end_date: project.estimated_end_date,
          ended_at: project.ended_at ?? null,
          ended_reason: project.ended_reason ?? null,
          hourly_rate: project.hourly_rate ?? null,
          client: project.account ? { id: project.account.id, name: project.account.name } : null,
        }}
        phases={[...(project.phases ?? [])].sort((a, b) => a.sort_order - b.sort_order)}
        milestones={[...(project.milestones ?? [])].sort((a, b) => (a.due_date ?? a.date).localeCompare(b.due_date ?? b.date))}
        milestoneDependentCounts={milestoneDependentCounts}
        engagement={ledgerEngagement}
        engagements={engagements.map((e) => ({ id: e.id, name: e.name, status: e.status }))}
        tasks={projectTasks}
        minutesByTask={minutesByTask}
        people={people.map((p) => ({ id: p.id, name: p.full_name }))}
        timeEntries={projectTime}
        imports={(importsRes.data ?? []) as Array<{ id: string; source_filename: string; status: string; task_count_committed: number | null; created_at: string }>}
        isAdmin={isAdmin}
        driveEnabled={driveConfigured()}
        today={londonTodayIso()}
        detailsPanel={<ProjectDetailsPanel project={project} />}
        meetingCount={meetings.length}
        meetingsPanel={
          <MeetingsTimeline
            bare
            meetings={meetings}
            description="Meetings filed on this project."
            emptyText="No meetings filed on this project yet."
          />
        }
      />
    </div>
  )
}
