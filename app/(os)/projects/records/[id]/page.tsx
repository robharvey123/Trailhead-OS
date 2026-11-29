import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getProjectById } from '@/lib/db/projects'
import { listEngagements } from '@/lib/db/engagements'
import { listProjectTasks } from '@/lib/db/engagement-tasks'
import { getTasksTimeTotals, listTimeEntries } from '@/lib/db/timesheet'
import { listPeople } from '@/lib/db/people'
import { getWorkstreams } from '@/lib/db/workstreams'
import type { BoardColumn, ProjectListItem } from '@/lib/types'
import ProjectKanbanTasks from '@/components/os/ProjectKanbanTasks'
import TimeLedger, { type TimeLedgerEngagement } from '@/components/time/TimeLedger'
import { createClient } from '@/lib/supabase/server'
import EngagementTasksClient from '@/app/(os)/engagements/[id]/tasks/EngagementTasksClient'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { mockupFontVars } from '@/lib/fonts'
import ProjectStatusPanel from '@/components/projects/ProjectStatusPanel'
import MilestoneList from '@/components/projects/MilestoneList'

function fmtDate(v: string) {
  return new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtTimeline(start: string | null, end: string | null): string {
  if (!start && !end) return 'No dates set'
  const f = (v: string) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
  if (start && end) return `${f(start)} to ${f(end)}`
  return start ? `From ${f(start)}` : `Until ${f(end as string)}`
}

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const project = await getProjectById(id, supabase).catch(() => null)

  if (!project) {
    notFound()
  }

  const profile = await getCurrentProfile(supabase).catch(() => null)
  const isAdmin = roleIsAdmin(profile?.role)

  // Status/engagement panel data.
  const engagements = await listEngagements({ excludeTerminal: true }, supabase).catch(() => [])
  let linkedEngagement: { id: string; name: string } | null = null
  if (project.engagement_id) {
    const match = engagements.find((e) => e.id === project.engagement_id)
    if (match) linkedEngagement = { id: match.id, name: match.name }
    else {
      const { data } = await supabase.from('engagements').select('id, name').eq('id', project.engagement_id).maybeSingle()
      linkedEngagement = data ? { id: data.id, name: data.name } : null
    }
  }
  const { count: openEngagementTaskCount } = await supabase
    .from('engagement_tasks')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', id)
    .not('status', 'in', '(done,cancelled)')

  // Kanban `tasks` cards for this project. getProjectById already loads them
  // (completed included), so no second query.
  const kanbanTasks = project.tasks ?? []
  const kanbanOpenCount = kanbanTasks.filter((t) => !t.completed_at).length
  const openTaskCount = (openEngagementTaskCount ?? 0) + kanbanOpenCount
  const kanbanWorkstreamIds = Array.from(
    new Set([project.workstream_id, ...kanbanTasks.map((t) => t.workstream_id)].filter((v): v is string => Boolean(v)))
  )

  const [projectTasks, taskPeople, projectTime, workstreams, boardColumns] = await Promise.all([
    listProjectTasks(id, supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
    listTimeEntries({ project_id: id, limit: 2000 }, supabase).catch(() => []),
    getWorkstreams(supabase).catch(() => []),
    supabase
      .from('board_columns')
      .select('id, workstream_id, label, sort_order')
      .in('workstream_id', kanbanWorkstreamIds)
      .then(({ data }) => (data ?? []) as BoardColumn[]),
  ])

  // The slide-over drops a card's project link unless the project is in its list.
  const projectOption: ProjectListItem = {
    id: project.id,
    workstream_id: project.workstream_id,
    account_id: project.account_id,
    owner_id: project.owner_id,
    pricing_tier_id: project.pricing_tier_id,
    name: project.name,
    title: project.title,
    description: null,
    brief: null,
    status: project.status,
    start_date: project.start_date,
    end_date: project.end_date,
    estimated_end_date: project.estimated_end_date,
    colour: project.colour,
    owner: project.owner,
    ai_planned: project.ai_planned,
    created_at: project.created_at,
    updated_at: project.updated_at,
    task_count: kanbanTasks.length,
    completed_task_count: kanbanTasks.length - kanbanOpenCount,
    contact_count: 0,
    next_milestone: null,
  }
  // A project with an engagement and no board cards renders exactly as before.
  const showKanban = kanbanTasks.length > 0 || !project.engagement_id
  const bothTaskSources = Boolean(project.engagement_id) && kanbanTasks.length > 0
  const minutesByTask = await getTasksTimeTotals(projectTasks.map((t) => t.id), supabase).catch(() => ({}))

  // Ledger context: the linked engagement's billing months, or calendar months.
  let ledgerEngagement: TimeLedgerEngagement | null = null
  if (project.engagement_id) {
    const { data: engRow } = await supabase
      .from('engagements')
      .select('id, code, name, included_hours_monthly, end_client_account_id, start_date, billing_month_start_day')
      .eq('id', project.engagement_id)
      .maybeSingle()
    ledgerEngagement = (engRow as TimeLedgerEngagement | null) ?? null
  }

  // Milestone dependents = tasks soft-linked via custom_fields.milestone_id (no FK).
  const milestoneDependentCounts: Record<string, number> = {}
  for (const t of project.tasks ?? []) {
    const mid = (t.custom_fields?.milestone_id ?? t.custom_fields?.milestoneId) as string | undefined
    if (mid) milestoneDependentCounts[mid] = (milestoneDependentCounts[mid] ?? 0) + 1
  }

  const imports = isAdmin
    ? (await supabase
        .from('roadmap_imports')
        .select('id, source_filename, status, task_count_committed, created_at')
        .eq('project_id', id)
        .order('created_at', { ascending: false })
        .limit(10)).data ?? []
    : []

  const summary = project.description || project.brief
  return (
    <>
      <div className={`thmock ${mockupFontVars}`} style={{ marginBottom: 16 }}>
        <div className="panel" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="field-label">Project</div>
              <h1 className="topbar-title" style={{ fontSize: 22, margin: '4px 0 0' }}>{project.title || project.name}</h1>
              {summary ? <p style={{ fontSize: 13, color: 'var(--text-2)', margin: '6px 0 0', maxWidth: 640 }}>{summary}</p> : null}
            </div>
            <Link href={`/projects/records/${id}/edit`} className="btn btn-ghost btn-sm">Edit project</Link>
          </div>
          <div style={{ display: 'flex', gap: 28, marginTop: 14, flexWrap: 'wrap' }}>
            <div>
              <div className="field-label">Owner</div>
              <div className="td-name">{project.owner || 'Unassigned'}</div>
            </div>
            <div>
              <div className="field-label">Timeline</div>
              <div className="td-name">{fmtTimeline(project.start_date, project.end_date ?? project.estimated_end_date)}</div>
            </div>
          </div>
        </div>
      </div>

      <div className={`thmock ${mockupFontVars}`} style={{ marginBottom: 16 }}>
        <ProjectStatusPanel
          projectId={id}
          status={project.status}
          endedAt={project.ended_at ?? null}
          endedReason={project.ended_reason ?? null}
          linkedEngagement={linkedEngagement}
          engagements={engagements.map((e) => ({ id: e.id, name: e.name, status: e.status }))}
          openTaskCount={openTaskCount}
          isAdmin={isAdmin}
        />
      </div>

      <div className={`thmock ${mockupFontVars}`} style={{ marginTop: 16 }}>
        <div className="panel" style={{ overflow: 'hidden' }}>
          <div className="panel-section-title" style={{ padding: '16px 20px 0' }}>Time</div>
          <TimeLedger
            rows={projectTime}
            scope={{ project_id: id, engagement_id: project.engagement_id ?? undefined }}
            engagement={ledgerEngagement}
            noEngagementNote={
              project.engagement_id
                ? null
                : "Time on this project won't count against any engagement allowance. Link an engagement in the status panel."
            }
          />
        </div>
      </div>

      {project.engagement_id ? (
        <div className={`thmock ${mockupFontVars}`} style={{ marginTop: 16 }}>
          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-section-title">{bothTaskSources ? 'Engagement tasks' : 'Tasks'}</div>
            <EngagementTasksClient
              engagementId={project.engagement_id}
              projectId={id}
              initialTasks={projectTasks}
              minutesByTask={minutesByTask}
              people={taskPeople.map((p) => ({ id: p.id, name: p.full_name }))}
              backHref={`/projects/records/${id}`}
            />
          </div>
        </div>
      ) : null}

      {showKanban ? (
        <div className={`thmock ${mockupFontVars}`} style={{ marginTop: 16 }}>
          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-section-title">{bothTaskSources ? 'Board tasks' : 'Tasks'}</div>
            <ProjectKanbanTasks
              projectId={id}
              workstreamId={project.workstream_id}
              tasks={kanbanTasks}
              columns={boardColumns}
              workstreams={workstreams}
              project={projectOption}
            />
          </div>
        </div>
      ) : null}

      {isAdmin ? (
        <div className={`thmock ${mockupFontVars}`} style={{ marginTop: 16 }}>
          <MilestoneList milestones={project.milestones ?? []} dependentCounts={milestoneDependentCounts} />
        </div>
      ) : null}

      {isAdmin ? (
        <div className={`thmock ${mockupFontVars}`} style={{ marginTop: 16 }}>
          <div className="panel" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div className="panel-section-title" style={{ margin: 0 }}>Roadmap imports</div>
              <Link className="btn btn-primary btn-sm" href={`/projects/records/${id}/import-roadmap`}>Import roadmap</Link>
            </div>
            {imports.length === 0 ? (
              <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No imports yet. Upload a .docx or .md roadmap to extract tasks.</p>
            ) : (
              <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>File</th><th>Status</th><th>Tasks</th><th>Imported</th></tr></thead>
                <tbody>
                  {imports.map((imp) => (
                    <tr key={imp.id} style={{ cursor: 'pointer' }}>
                      <td className="td-name">
                        <Link href={`/projects/records/${id}/import-roadmap?import_id=${imp.id}`}>{imp.source_filename}</Link>
                      </td>
                      <td><span className="channel-tag">{imp.status}</span></td>
                      <td className="td-mono">{imp.task_count_committed ?? '—'}</td>
                      <td className="td-mono">{fmtDate(imp.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}
