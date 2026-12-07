import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { currentPeriodHoursByEngagement, listEngagements } from '@/lib/db/engagements'
import { londonTodayIso, formatBillingPeriod } from '@/lib/engagements/periods'
import { attentionFor, engagementTabFor, type AttentionItem } from '@/lib/engagements/view'
import { mockupFontVars } from '@/lib/fonts'
import EngagementsClient, { type EngagementListRow } from '@/components/os/engagements/EngagementsClient'

export const metadata = { title: 'Engagements' }

export default async function EngagementsPage({ searchParams }: { searchParams?: Promise<{ tab?: string; q?: string }> }) {
  const sp = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const engagements = await listEngagements({}, supabase).catch(() => [])
  const ids = engagements.map((e) => e.id)

  const [periodHours, feesRes, approvalsRes, billingRes, projectsRes] = await Promise.all([
    // Each engagement's CURRENT billing month (its own start day, e.g. 15th to 14th).
    currentPeriodHoursByEngagement(engagements, supabase).catch(() => new Map()),
    ids.length
      ? supabase.from('tier1_milestones').select('engagement_id, performance_fee').in('engagement_id', ids).eq('is_complete', true).is('fee_invoice_id', null)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from('approval_requests').select('engagement_id').in('engagement_id', ids).eq('status', 'Open')
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from('engagement_billing_summary').select('engagement_id, overdue_count').in('engagement_id', ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from('projects').select('engagement_id').in('engagement_id', ids).not('status', 'in', '(completed,cancelled)')
      : Promise.resolve({ data: [] }),
  ])

  const count = <T extends { engagement_id: string | null }>(rows: T[] | null | undefined) => {
    const m = new Map<string, number>()
    for (const r of rows ?? []) if (r.engagement_id) m.set(r.engagement_id, (m.get(r.engagement_id) ?? 0) + 1)
    return m
  }
  const fees = count((feesRes.data ?? []) as Array<{ engagement_id: string }>)
  const approvals = count((approvalsRes.data ?? []) as Array<{ engagement_id: string }>)
  const projects = count((projectsRes.data ?? []) as Array<{ engagement_id: string }>)
  const overdue = new Map(((billingRes.data ?? []) as Array<{ engagement_id: string; overdue_count: number | null }>).map((r) => [r.engagement_id, Number(r.overdue_count ?? 0)]))

  const today = londonTodayIso()
  const rows: EngagementListRow[] = engagements.map((e) => {
    const h = periodHours.get(e.id)
    const used = h?.used ?? 0
    const attention: AttentionItem[] = attentionFor(
      {
        status: e.status,
        end_date: e.end_date,
        notice_date: e.notice_date,
        auto_renews: e.auto_renews,
        renewal_term_months: e.renewal_term_months,
        hoursUsed: used,
        hoursIncluded: e.included_hours_monthly,
        overageThreshold: e.approval_thresholds?.hours_overage_hours ?? null,
        feesToInvoice: fees.get(e.id) ?? 0,
        openApprovals: approvals.get(e.id) ?? 0,
        overdueInvoices: overdue.get(e.id) ?? 0,
      },
      today
    )
    return {
      id: e.id,
      name: e.name,
      code: e.code,
      status: e.status,
      tab: engagementTabFor(e.status),
      client: e.end_client?.name ?? null,
      billedVia: e.billed_via && e.billed_via.id !== e.end_client_account_id ? e.billed_via.name : null,
      internal: e.engagement_type.startsWith('internal'),
      currency: e.currency || 'GBP',
      retainer: e.retainer_amount_monthly,
      dayRate: e.day_rate,
      hoursUsed: used,
      hoursIncluded: e.included_hours_monthly,
      period: h ? formatBillingPeriod(h.period) : null,
      startDate: e.start_date,
      endDate: e.end_date,
      noticeDate: e.notice_date ?? null,
      autoRenews: e.auto_renews,
      renewalTermMonths: e.renewal_term_months,
      openProjects: projects.get(e.id) ?? 0,
      attention,
    }
  })

  return (
    <div className={`thmock ${mockupFontVars}`}>
      <EngagementsClient rows={rows} today={today} initialTab={sp?.tab ?? 'active'} initialQuery={sp?.q ?? ''} />
    </div>
  )
}
