import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getEngagement, engagementLinkCounts, engagementAccountIds } from '@/lib/db/engagements'
import { getEngagementTouchpoints } from '@/lib/db/touchpoints'
import { listConversationsForEngagement, withMessages } from '@/lib/db/whatsapp'
import { listTimeEntries, getTasksTimeTotals } from '@/lib/db/timesheet'
import { listApprovals } from '@/lib/db/approvals'
import { listContributors } from '@/lib/db/contributors'
import { listPeople } from '@/lib/db/people'
import { getAccounts } from '@/lib/db/accounts'
import { listEngagementTasks } from '@/lib/db/engagement-tasks'
import { buildInvoiceRows, type ListPayment } from '@/lib/invoices/list'
import { londonTodayIso } from '@/lib/engagements/periods'
import { nextMilestone } from '@/lib/projects/view'
import { mockupFontVars } from '@/lib/fonts'
import type { Invoice } from '@/lib/types'
import EngagementDetailClient, { type EngagementProjectRow } from '@/components/os/engagements/EngagementDetailClient'
import EngagementDetailsPanel from '@/components/os/engagements/EngagementDetailsPanel'
import MeetingsTimeline from '@/components/os/MeetingsTimeline'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { reportPresets } from '@/lib/reports/generate'
import { listMeetingsForEngagement } from '@/lib/db/meetings'
import { driveConfigured } from '@/lib/google/drive'
import { listRetainerLinks } from '@/lib/retainers/link-list'

export const metadata = { title: 'Engagement' }

export default async function EngagementDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const detail = await getEngagement(id, supabase).catch(() => null)
  if (!detail) notFound()

  const [
    timeEntries,
    projectsRes,
    accounts,
    docsRes,
    linkCounts,
    contributors,
    people,
    touchpoints,
    whatsappConversations,
    approvals,
    tasks,
    invoicesRes,
    retainers,
  ] = await Promise.all([
    listTimeEntries({ engagement_id: id, limit: 2000 }, supabase).catch(() => []),
    supabase.from('projects').select('id, name, title, status, start_date, end_date, estimated_end_date').eq('engagement_id', id).order('created_at', { ascending: false }),
    getAccounts({}, supabase).catch(() => []),
    supabase
      .from('engagement_documents')
      .select('id, type, title, week_start, created_at, file_path, file_name, mime_type, size_bytes, drive_file_id')
      .eq('engagement_id', id)
      .eq('upload_state', 'live')
      .order('created_at', { ascending: false }),
    engagementLinkCounts(id, supabase).catch(() => ({ projects: 0, timeEntries: 0, milestones: 0, approvals: 0, documents: 0, touchpoints: 0 })),
    listContributors(id, supabase).catch(() => []),
    listPeople({ activeOnly: true }, supabase).catch(() => []),
    getEngagementTouchpoints(id, engagementAccountIds(detail), supabase).catch(() => []),
    listConversationsForEngagement(id, supabase)
      .then((c) => withMessages(c, { includeDrafts: true, limit: 500 }, supabase))
      .catch(() => []),
    listApprovals(id, supabase).catch(() => []),
    listEngagementTasks(id, supabase).catch(() => []),
    supabase.from('invoices').select('*').eq('engagement_id', id).is('deleted_at', null).order('issue_date', { ascending: false }),
    listRetainerLinks(supabase, { engagementId: id }).catch(() => []),
  ])

  const projectRows = (projectsRes.data ?? []) as Array<{ id: string; name: string; title: string | null; status: string; start_date: string | null; end_date: string | null; estimated_end_date: string | null }>
  const projectIds = projectRows.map((p) => p.id)
  const invoices = (invoicesRes.data ?? []) as Invoice[]
  const invoiceIds = invoices.map((i) => i.id)

  const [minutesByTask, projectTaskRes, paymentsRes, meetings, milestonesRes] = await Promise.all([
    getTasksTimeTotals(tasks.map((t) => t.id), supabase).catch(() => ({})),
    projectIds.length ? supabase.from('engagement_tasks').select('project_id, status').in('project_id', projectIds) : Promise.resolve({ data: [] }),
    invoiceIds.length ? supabase.from('invoice_payments').select('invoice_id, amount, currency, paid_on, method').in('invoice_id', invoiceIds) : Promise.resolve({ data: [] }),
    listMeetingsForEngagement(id, projectIds, supabase).catch(() => []),
    projectIds.length ? supabase.from('project_milestones').select('project_id, title, due_date, status').in('project_id', projectIds) : Promise.resolve({ data: [] }),
  ])

  const taskTally = new Map<string, { total: number; done: number }>()
  for (const t of (projectTaskRes.data ?? []) as Array<{ project_id: string; status: string }>) {
    const c = taskTally.get(t.project_id) ?? { total: 0, done: 0 }
    c.total += 1
    if (t.status === 'done') c.done += 1
    taskTally.set(t.project_id, c)
  }
  // Time rolls up from each project to this engagement.
  const projectMinutes = new Map<string, number>()
  for (const t of timeEntries) {
    if (t.project_id && !t.is_running) projectMinutes.set(t.project_id, (projectMinutes.get(t.project_id) ?? 0) + (t.duration_minutes ?? 0))
  }
  const milestoneRows = (milestonesRes.data ?? []) as Array<{ project_id: string; title: string; due_date: string; status: string }>
  const projects: EngagementProjectRow[] = projectRows.map((p) => {
    const next = nextMilestone(milestoneRows.filter((m) => m.project_id === p.id).map((m) => ({ ...m, id: m.title })))
    return {
      id: p.id,
      name: p.title || p.name,
      status: p.status,
      end: p.end_date ?? p.estimated_end_date,
      tasks: taskTally.get(p.id)?.total ?? 0,
      done: taskTally.get(p.id)?.done ?? 0,
      hours: (projectMinutes.get(p.id) ?? 0) / 60,
      next: next ? { title: next.title, date: next.due_date } : null,
    }
  })

  const today = londonTodayIso()
  const payments = ((paymentsRes.data ?? []) as ListPayment[]).map((p) => ({ ...p, amount: Number(p.amount) }))
  const clientName = detail.engagement.billed_via?.name ?? detail.engagement.end_client?.name ?? null
  const invoiceRows = buildInvoiceRows({
    invoices,
    payments,
    events: [],
    names: new Map(invoices.map((i) => [i.id, { client: i.bill_to_name ?? clientName, sub: null, email: null }])),
    today,
  })

  const accountOptions = accounts.map((a) => ({ id: a.id, name: a.name }))
  // One-click client reports are admin-only (generation needs an admin).
  const profile = await getCurrentProfile(supabase).catch(() => null)
  const presets = profile && roleIsAdmin(profile.role)
    ? reportPresets({ start_date: detail.engagement.start_date ?? null, billing_month_start_day: detail.engagement.billing_month_start_day ?? null })
    : []

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <EngagementDetailClient
        detail={detail}
        today={today}
        timeEntries={timeEntries}
        projects={projects}
        accounts={accountOptions}
        documents={(docsRes.data ?? []) as Array<{ id: string; type: string; title: string | null; week_start: string | null; created_at: string; file_path: string | null; file_name: string | null; mime_type: string | null; size_bytes: number | null; drive_file_id: string | null }>}
        driveEnabled={driveConfigured()}
        approvals={approvals}
        linkCounts={linkCounts}
        contributors={contributors}
        people={people}
        touchpoints={touchpoints}
        whatsappConversations={whatsappConversations}
        tasks={tasks}
        minutesByTask={minutesByTask}
        invoices={invoiceRows}
        retainers={retainers}
        detailsPanel={<EngagementDetailsPanel engagement={detail.engagement} accounts={accountOptions} />}
        meetingCount={meetings.length}
        reportPresets={presets}
        meetingsPanel={
          <MeetingsTimeline
            meetings={meetings}
            description="Meetings filed on this engagement or its projects."
            emptyText="No meetings filed here yet. Pick this engagement on a meeting, or in Trailhead Notes' Send to OS."
          />
        }
      />
    </div>
  )
}
