import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { getEngagementTask, listTaskComments, listTaskActivity } from '@/lib/db/engagement-tasks'
import { getRunningTimer, getTaskTimeSummary, listTaskTimeEntries } from '@/lib/db/timesheet'
import { listPeople } from '@/lib/db/people'
import { markRead } from '../actions'
import { mockupFontVars } from '@/lib/fonts'
import CommentThread from '@/components/tasks/CommentThread'
import TaskDetailControls from '@/components/tasks/TaskDetailControls'
import TaskTitleEditor from '@/components/tasks/TaskTitleEditor'
import TaskDescriptionEditor from '@/components/tasks/TaskDescriptionEditor'
import CopyPromptButton from '@/components/tasks/CopyPromptButton'
import TaskTimer from '@/components/tasks/TaskTimer'
import TaskTimeLog from '@/components/tasks/TaskTimeLog'
import TaskStatusBadge from '@/components/tasks/TaskStatusBadge'
import TaskDoneButton from '@/components/tasks/TaskDoneButton'
import {
  ENGAGEMENT_TASK_PRIORITY_LABELS,
  ENGAGEMENT_TASK_STATUS_LABELS,
  type EngagementTaskActivity,
} from '@/lib/types'

export const metadata = { title: 'Task' }

function fmtDate(v: string | null) {
  return v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
}
function fmtAt(v: string) {
  return new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function activityText(a: EngagementTaskActivity): string {
  const p = a.payload || {}
  switch (a.kind) {
    case 'created': return 'created this task'
    case 'status_changed': return `moved ${ENGAGEMENT_TASK_STATUS_LABELS[(p.from as keyof typeof ENGAGEMENT_TASK_STATUS_LABELS) ] ?? p.from} → ${ENGAGEMENT_TASK_STATUS_LABELS[(p.to as keyof typeof ENGAGEMENT_TASK_STATUS_LABELS)] ?? p.to}`
    case 'assigned': return p.to ? 'changed the assignee' : 'unassigned this task'
    case 'due_date_changed': return `changed the due date to ${p.to ? fmtDate(String(p.to)) : 'none'}`
    case 'priority_changed': return `set priority to ${ENGAGEMENT_TASK_PRIORITY_LABELS[(p.to as keyof typeof ENGAGEMENT_TASK_PRIORITY_LABELS)] ?? p.to}`
    case 'title_changed': return 'renamed the task'
    case 'description_changed': return 'updated the description'
    case 'labels_changed': return 'updated the labels'
    case 'commented': return 'commented'
    default: return a.kind
  }
}

/** A board route gets "Back to board"; anything else (e.g. a project detail) gets "Back". */
function looksLikeBoard(path: string): boolean {
  const bare = path.split('?')[0]
  return bare === '/my-work' || bare === '/tasks' || bare.endsWith('/tasks')
}

export default async function TaskDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string }>
}) {
  const { id } = await params
  const { from } = await searchParams
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')

  const task = await getEngagementTask(id, supabase).catch(() => null)
  if (!task) notFound()

  // Where "Back" goes. Trust ?from only if it's an in-app absolute path (no
  // open-redirect). Otherwise best-guess: admins live on engagement boards,
  // everyone else on their personal board.
  const safeFrom = from && from.startsWith('/') ? from : null
  const backHref =
    safeFrom ??
    (roleIsAdmin(profile.role) && task.engagement_id ? `/engagements/${task.engagement_id}/tasks` : '/tasks')
  const backLabel = backHref.split('?')[0] === '/tasks' ? 'Back to tasks' : looksLikeBoard(backHref) ? 'Back to board' : 'Back'

  const [comments, activity, people, runningTimer, timeSummary, timeEntries] = await Promise.all([
    listTaskComments(id, supabase).catch(() => []),
    listTaskActivity(id, supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
    getRunningTimer(supabase).catch(() => null),
    getTaskTimeSummary(id, supabase).catch(() => ({ totalMinutes: 0, billableMinutes: 0, people: [] })),
    listTaskTimeEntries(id, supabase).catch(() => []),
  ])

  // Default billable for the Log-time modal follows the engagement type.
  let defaultBillable = true
  if (task.engagement_id) {
    const { data: eng } = await supabase.from('engagements').select('is_billable').eq('id', task.engagement_id).maybeSingle()
    defaultBillable = eng?.is_billable ?? true
  }

  // Labels already used on this engagement (or project), offered as chips.
  let availableLabels: string[] = []
  if (task.engagement_id || task.project_id) {
    let q = supabase.from('engagement_tasks').select('labels').limit(500)
    q = task.engagement_id ? q.eq('engagement_id', task.engagement_id) : q.eq('project_id', task.project_id as string)
    const { data: rows } = await q
    availableLabels = Array.from(new Set(((rows ?? []) as { labels: string[] | null }[]).flatMap((r) => r.labels ?? []))).sort((a, b) => a.localeCompare(b))
  }

  // Opening the detail clears the unread cursor for this person.
  if (profile.person_id) await markRead(id).catch(() => {})

  const canEdit =
    roleIsAdmin(profile.role) ||
    task.assignee_person_id === profile.person_id ||
    task.reporter_person_id === profile.person_id

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <PageHeader
        back={{ href: backHref, label: backLabel }}
        title={canEdit ? <TaskTitleEditor taskId={task.id} title={task.title} /> : task.title}
        description={<TaskStatusBadge status={task.status} />}
        actions={canEdit ? <TaskDoneButton taskId={task.id} status={task.status} /> : undefined}
      />
      <div className="panel overflow-hidden">
        <div className="grid grid-cols-1 gap-[18px] p-4 sm:p-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="grid gap-4">
            {canEdit ? (
              <TaskDetailControls
                taskId={task.id}
                status={task.status}
                position={task.position}
                assigneePersonId={task.assignee_person_id}
                priority={task.priority}
                dueDate={task.due_date}
                estimateMinutes={task.estimate_minutes ?? null}
                labels={task.labels}
                availableLabels={availableLabels}
                people={people.map((p) => ({ id: p.id, name: p.full_name }))}
                canDelete={roleIsAdmin(profile.role) || task.reporter_person_id === profile.person_id}
                afterDeleteHref={backHref}
              />
            ) : null}

            <div className="card">
              <div className="panel-section-title">
                <span>Description</span>
                <CopyPromptButton description={task.description} />
              </div>
              {canEdit ? (
                <TaskDescriptionEditor taskId={task.id} description={task.description} />
              ) : (
                <p className={`m-0 whitespace-pre-wrap text-[13px] ${task.description ? 'text-[var(--text)]' : 'text-[var(--text-3)]'}`}>{task.description || 'No description.'}</p>
              )}
            </div>

            <div className="card">
              <div className="panel-section-title">Time logged</div>
              <TaskTimeLog
                taskId={task.id}
                defaultBillable={defaultBillable}
                canLog={!!profile.person_id}
                summary={timeSummary}
                entries={timeEntries}
              />
            </div>

            <div className="card">
              <div className="panel-section-title">Comments</div>
              <CommentThread taskId={task.id} comments={comments} canComment={!!profile.person_id} />
            </div>
          </div>

          <div className="grid content-start gap-4">
            <div className="card">
              <div className="panel-section-title">Details</div>
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
                {task.project ? (<><dt className="field-label">Project</dt><dd><Link href={`/projects/records/${task.project.id}`}>{task.project.name}</Link></dd></>) : null}
                <dt className="field-label">Engagement</dt><dd>{task.engagement ? <Link href={`/engagements/${task.engagement.id}/tasks`}>{task.engagement.name}</Link> : '—'}</dd>
                <dt className="field-label">Reporter</dt><dd>{task.reporter?.full_name ?? '—'}</dd>
                <dt className="field-label">Completed</dt><dd className="td-num">{fmtDate(task.completed_at)}</dd>
                {/* Priority/Assignee/Due/Labels are editable above for editors; show read-only here only for viewers. */}
                {!canEdit ? (
                  <>
                    <dt className="field-label">Priority</dt><dd>{ENGAGEMENT_TASK_PRIORITY_LABELS[task.priority]}</dd>
                    <dt className="field-label">Assignee</dt><dd>{task.assignee?.full_name ?? '—'}</dd>
                    <dt className="field-label">Due</dt><dd className="td-num">{fmtDate(task.due_date)}</dd>
                    {task.labels.length ? <><dt className="field-label">Labels</dt><dd>{task.labels.join(', ')}</dd></> : null}
                  </>
                ) : null}
              </dl>
            </div>

            <div className="card">
              <div className="panel-section-title">Time</div>
              <TaskTimer
                taskId={task.id}
                projectId={task.project_id ?? null}
                engagementId={task.engagement_id ?? null}
                initialRunning={runningTimer}
                loggedMinutes={timeSummary.totalMinutes}
              />
            </div>

            <div className="card">
              <div className="panel-section-title">Activity</div>
              {activity.length === 0 ? <p className="text-xs text-[var(--text-3)]">No activity.</p> : (
                <ul className="m-0 grid list-none gap-2 p-0">
                  {activity.map((a) => (
                    <li key={a.id} className="text-xs text-[var(--text-2)]">
                      <span>{activityText(a)}</span>
                      <span className="td-num ml-1.5">{fmtAt(a.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
