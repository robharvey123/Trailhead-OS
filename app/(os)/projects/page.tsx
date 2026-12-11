import ProjectListClient, { type ProjectListRow } from '@/components/os/projects/ProjectListClient'
import { getProjects } from '@/lib/db/projects'
import { londonTodayIso } from '@/lib/engagements/periods'
import { mockupFontVars } from '@/lib/fonts'
import { milestoneState, nextMilestone, projectClient, projectTabFor, timelineState } from '@/lib/projects/view'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Projects' }

// Old ?status= links keep working.
const LEGACY_TAB: Record<string, string> = { completed: 'done', cancelled: 'done' }

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string; tab?: string; search?: string; q?: string }>
}) {
  const sp = searchParams ? await searchParams : undefined
  const rawTab = sp?.tab ?? sp?.status ?? 'active'
  const supabase = await createClient()

  const projects = await getProjects({}, supabase).catch(() => [])
  const ids = projects.map((p) => p.id)
  const engagementIds = [...new Set(projects.map((p) => p.engagement_id).filter((x): x is string => Boolean(x)))]

  const [milestonesRes, engagementsRes, minutesRes] = await Promise.all([
    ids.length ? supabase.from('project_milestones').select('id, project_id, title, due_date, status').in('project_id', ids) : Promise.resolve({ data: [] }),
    engagementIds.length ? supabase.from('engagements').select('id, name, code, end_client:accounts!end_client_account_id(id,name)').in('id', engagementIds) : Promise.resolve({ data: [] }),
    ids.length ? supabase.from('time_entries').select('project_id, duration_minutes').in('project_id', ids).eq('is_running', false) : Promise.resolve({ data: [] }),
  ])

  const milestones = (milestonesRes.data ?? []) as Array<{ id: string; project_id: string; title: string; due_date: string; status: string }>
  const engagements = new Map(((engagementsRes.data ?? []) as unknown as Array<{ id: string; name: string; code: string | null; end_client: { id: string; name: string } | null }>).map((e) => [e.id, e]))
  const minutes = new Map<string, number>()
  for (const t of (minutesRes.data ?? []) as Array<{ project_id: string; duration_minutes: number | null }>) {
    minutes.set(t.project_id, (minutes.get(t.project_id) ?? 0) + (t.duration_minutes ?? 0))
  }

  const today = londonTodayIso()
  const rows: ProjectListRow[] = projects.map((p) => {
    const ms = milestones.filter((m) => m.project_id === p.id)
    const next = nextMilestone(ms)
    const ended = p.status === 'completed' || p.status === 'cancelled'
    const end = p.end_date ?? p.estimated_end_date
    const timeline = timelineState(p.start_date, end, today, ended)
    const eng = p.engagement_id ? engagements.get(p.engagement_id) : undefined
    return {
      id: p.id,
      name: p.title || p.name,
      summary: p.description || p.brief || null,
      status: p.status,
      tab: projectTabFor(p.status),
      client: projectClient(p.account ? { id: p.account.id, name: p.account.name } : null, eng ?? null).client?.name ?? null,
      engagement: eng ? { id: eng.id, name: eng.name, code: eng.code } : null,
      owner: p.owner,
      tasks: p.task_count,
      done: p.completed_task_count,
      milestones: { total: ms.length, achieved: ms.filter((m) => m.status === 'achieved').length },
      next: next ? { title: next.title, date: next.due_date, ...milestoneState(next, today) } : null,
      lateMilestones: ms.filter((m) => m.status === 'pending' && m.due_date < today).length,
      timeline,
      hours: (minutes.get(p.id) ?? 0) / 60,
    }
  })

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <ProjectListClient rows={rows} initialTab={LEGACY_TAB[rawTab] ?? rawTab} initialQuery={sp?.q ?? sp?.search ?? ''} />
    </div>
  )
}
